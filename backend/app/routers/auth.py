"""Auth endpoints: setup, login/logout, the /me probe and self password change.

Audit events are emitted here (the endpoint layer has the request IP and the
DB facts); auth.py/crud.py stay audit-free per the project convention.
"""

import logging

from fastapi import APIRouter, HTTPException, Request, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import auth, crud, errors, models, rate_limit, recurring, schemas
from ..deps import (
    CSRF_HEADER_NAME,
    DB,
    SESSION_COOKIE_NAME,
    CurrentUser,
    RawCurrentUser,
    clear_session_cookies,
    set_session_cookies,
)
from ..logging_config import client_ip, safe

audit = logging.getLogger("pocketlog.audit")

router = APIRouter()


def _needs_setup(db: Session) -> tuple[bool, str | None]:
    """Is setup mode active? If so, with an optional username suggestion.

    Three cases:
    1. No user in the database → no suggestion; the operator chooses username
       and password.
    2. Exactly one admin exists but has no ``password_hash`` yet → the existing
       admin promoted by the migration. The suggestion carries the username and
       the frontend makes the field read-only.
    3. Otherwise (at least one admin with a password) → no setup anymore.
    """
    if crud.count_users(db) == 0:
        return True, None
    pending = crud.get_pending_admin(db)
    if pending is not None:
        return True, pending.username
    return False, None


@router.get("/api/auth/setup-status", response_model=schemas.SetupStatus)
def setup_status(db: DB):
    needs, suggested = _needs_setup(db)
    return schemas.SetupStatus(
        needs_setup=needs,
        suggested_username=suggested,
        default_locale=crud.DEFAULT_LOCALE,
    )


@router.post("/api/auth/setup")
def setup_admin(
    payload: schemas.SetupRequest,
    request: Request,
    response: Response,
    db: DB,
):
    # Per-IP throttle: setup shares the login limiter — an attacker probing
    # for a half-initialised install (or racing the operator for the first
    # admin) burns the same per-IP budget as failed logins.
    throttle_ip = rate_limit.limiter_ip(request)
    blocked = rate_limit.check_blocked(throttle_ip)
    if blocked is not None:
        audit.warning(
            "auth.setup.ip_throttled ip=%s seconds=%s", client_ip(request), blocked
        )
        return _lockout_response(response, blocked)

    needs, suggested = _needs_setup(db)
    if not needs:
        # Setup is already done: leave no admin override path open.
        rate_limit.record_failure(throttle_ip)
        raise errors.conflict("setup_already_done")

    if suggested is not None:
        # Existing admin: the username comes from the database, only the
        # password is accepted.
        user = crud.get_user_by_username(db, suggested)
        if user is None or not user.is_admin or user.password_hash is not None:
            # Race: the state changed between the status check and the setup.
            # Abort cleanly.
            rate_limit.record_failure(throttle_ip)
            raise errors.conflict("setup_already_done")
        crud.set_user_password(db, user, payload.password, force_change=False)
        # Apply the locale from the setup screen to the migrated admin too: the
        # categories may already be seeded (in German), but the UI locale
        # should follow the choice.
        crud.update_settings(db, user.id, schemas.SettingsUpdate(locale=payload.locale))
        mode = "migrated"
    else:
        # Fresh install: new admin user with the chosen username.
        try:
            user = crud.create_user(
                db,
                username=payload.username,
                password=payload.password,
                is_admin=True,
                force_change_password=False,
                locale=payload.locale,
            )
        except IntegrityError:
            # Race with a parallel setup attempt: the username already exists.
            # For the second attempt the database is now initialised.
            rate_limit.record_failure(throttle_ip)
            raise errors.conflict("setup_already_done")
        mode = "fresh"

    audit.info(
        "setup.admin_created id=%s username=%s ip=%s mode=%s",
        user.id,
        user.username,
        client_ip(request),
        mode,
    )

    # Sign in right away, so the app doesn't fall back to the login flow.
    user_agent = request.headers.get("user-agent")
    session, plain = auth.create_session(
        db, user, remember_me=False, user_agent=user_agent
    )
    set_session_cookies(
        response,
        plain,
        session.csrf_token,
        remember_me=False,
        request=request,
        expires_at=session.expires_at,
    )
    return {"ok": True}


@router.post("/api/auth/login")
def login(payload: schemas.LoginRequest, request: Request, response: Response, db: DB):
    user_agent = request.headers.get("user-agent")
    username = payload.username.strip()

    ip = client_ip(request)

    # Per-IP throttle first: an IP that keeps failing gets a 429 before any
    # user lookup or Argon2 work. Catches what the per-user lockout can't —
    # guesses distributed across many usernames — and makes hammering one
    # known username into a lockout-DoS cost the attacker their source IP.
    throttle_ip = rate_limit.limiter_ip(request)
    blocked = rate_limit.check_blocked(throttle_ip)
    if blocked is not None:
        audit.warning("auth.login.ip_throttled ip=%s seconds=%s", ip, blocked)
        return _lockout_response(response, blocked)

    user = crud.get_user_by_username(db, username) if username else None

    if user is None or not user.is_active or user.password_hash is None:
        # Constant-time verify against a dummy hash, so username enumeration
        # via timing doesn't work.
        auth.verify_password_dummy()
        rate_limit.record_failure(throttle_ip)
        # reason is logged server-side only — never returned to the client, so
        # it does not enable username enumeration.
        audit.warning(
            "auth.login.failure username=%s ip=%s reason=unknown_user",
            safe(username),
            ip,
        )
        raise HTTPException(status_code=401, detail="invalid_credentials")

    locked = auth.current_lockout_seconds(user)
    if locked is not None:
        # No verification at all during an active lockout. Counts against the
        # IP budget too: hammering a locked account is the lockout-DoS pattern.
        rate_limit.record_failure(throttle_ip)
        audit.warning(
            "auth.login.during_lockout user=%s id=%s ip=%s seconds=%s",
            user.username,
            user.id,
            ip,
            locked,
        )
        return _lockout_response(response, locked)

    if not auth.verify_password(payload.password, user.password_hash):
        rate_limit.record_failure(throttle_ip)
        lockout = auth.record_failed_login(db, user)
        if lockout is not None:
            audit.warning(
                "auth.login.lockout_triggered user=%s id=%s ip=%s seconds=%s",
                user.username,
                user.id,
                ip,
                lockout,
            )
            return _lockout_response(response, lockout)
        audit.warning(
            "auth.login.failure username=%s ip=%s reason=bad_password",
            safe(username),
            ip,
        )
        raise HTTPException(status_code=401, detail="invalid_credentials")

    auth.clear_failed_login(db, user)
    # Opportunistic hash upgrade: if argon2-cffi's default parameters have
    # moved since this hash was written, re-hash with the (only here
    # legitimately available) plaintext. Never fails the login.
    if auth.maybe_rehash_password(db, user, payload.password):
        audit.info("auth.password.rehashed id=%s", user.id)
    session, plain = auth.create_session(
        db, user, remember_me=payload.remember_me, user_agent=user_agent
    )
    set_session_cookies(
        response,
        plain,
        session.csrf_token,
        remember_me=payload.remember_me,
        request=request,
        expires_at=session.expires_at,
    )
    audit.info(
        "auth.login.success user=%s id=%s ip=%s ua=%s",
        user.username,
        user.id,
        ip,
        safe(user_agent or "unknown"),
    )
    # Symmetric with /api/auth/me: run the recurring catch-up so the
    # "N transactions added automatically" banner also fires on the
    # first request after a long-paused user comes back. Skipped when
    # the user lands in the force-change-password view, mirroring the
    # /me path.
    materialized = 0
    if not user.force_change_password:
        materialized = recurring.catch_up_safely(db, user)
        if materialized:
            audit.info(
                "recurring.catchup id=%s count=%s trigger=login",
                user.id,
                materialized,
            )
    return {
        "user": schemas.UserMe(
            id=user.id,
            username=user.username,
            is_admin=user.is_admin,
            force_change_password=user.force_change_password,
            csrf_token=session.csrf_token,
            recurring_materialized_count=materialized,
        )
    }


def _lockout_response(response: Response, seconds: int) -> Response:
    """429 + Retry-After. The JSON body lets the frontend show a meaningful
    message."""
    body = f'{{"detail":"too_many_attempts","retry_after":{seconds}}}'
    r = Response(
        content=body,
        status_code=429,
        media_type="application/json",
        headers={"Retry-After": str(seconds)},
    )
    # Clean cookies here too, in case an old one is still around.
    clear_session_cookies(r)
    return r


@router.post("/api/auth/logout", status_code=204)
def logout(request: Request, db: DB):
    plain = request.cookies.get(SESSION_COOKIE_NAME)
    if plain:
        session = auth.get_session_by_token(db, plain)
        if session is not None:
            # CSRF check: logout changes state.
            sent = request.headers.get(CSRF_HEADER_NAME, "")
            if not sent or not auth.constant_time_eq(sent, session.csrf_token):
                raise HTTPException(status_code=403, detail="csrf_mismatch")
            user_id = session.user_id
            auth.revoke_session(db, session)
            audit.info("auth.logout id=%s ip=%s", user_id, client_ip(request))
    # Clear the cookies on the *returned* response: headers set on the injected
    # sub-response are lost as soon as an endpoint returns a Response directly
    # (FastAPI only merges them on the serialised path). Before, the dead
    # session cookie stayed in the browser and was sent with every request.
    resp = Response(status_code=204)
    clear_session_cookies(resp, request)
    return resp


@router.get("/api/auth/me", response_model=schemas.UserMe)
def auth_me(request: Request, response: Response, db: DB, user: RawCurrentUser):
    # Opportunistic housekeeping: prune expired sessions system-wide. Damped
    # internally, so this is a no-op on most requests. /me is called on
    # every app boot/reload, making it a reliable, traffic-proportional hook
    # without a separate cron/scheduler.
    auth.maybe_cleanup_expired_sessions(db)
    # The CSRF token comes from the session row that get_current_user already
    # validated. Fetched once more via the id in request.state.
    session_id = getattr(request.state, "session_id", None)
    session = db.get(models.Session, session_id) if session_id else None
    csrf = session.csrf_token if session else ""
    # Recurring catch-up runs here so the count can be carried in the
    # response: the frontend uses it to show a one-time info banner
    # ("N transactions added automatically"). Wrapped in catch_up_safely
    # so a broken rule can never block auth.
    materialized = 0
    if not user.force_change_password:
        materialized = recurring.catch_up_safely(db, user)
        if materialized:
            audit.info(
                "recurring.catchup id=%s count=%s trigger=auth_me",
                user.id,
                materialized,
            )
    return schemas.UserMe(
        id=user.id,
        username=user.username,
        is_admin=user.is_admin,
        force_change_password=user.force_change_password,
        csrf_token=csrf,
        recurring_materialized_count=materialized,
    )


# ---------------------------------------------------------------------
# Session self-service ("signed-in devices")
# ---------------------------------------------------------------------
# Session-only by construction: CurrentUser rides on the session cookie, and
# there is no bearer-token path to these routes — an API key must never be
# able to enumerate or kill browser sessions.


@router.get("/api/auth/sessions", response_model=list[schemas.SessionOut])
def list_sessions(request: Request, db: DB, user: CurrentUser):
    current_id = getattr(request.state, "session_id", None)
    return [
        schemas.SessionOut(
            id=s.id,
            created_at=s.created_at,
            last_seen_at=s.last_seen_at,
            remember_me=s.remember_me,
            user_agent=s.user_agent,
            current=s.id == current_id,
        )
        for s in auth.list_user_sessions(db, user.id)
    ]


@router.delete("/api/auth/sessions", response_model=schemas.SessionsRevokeResult)
def revoke_other_sessions(request: Request, db: DB, user: CurrentUser):
    """Revoke every session except the one making this request."""
    current_id = getattr(request.state, "session_id", None)
    revoked = auth.revoke_all_user_sessions(db, user.id, except_id=current_id)
    audit.info(
        "auth.session.revoked_others id=%s count=%s ip=%s",
        user.id,
        revoked,
        client_ip(request),
    )
    return schemas.SessionsRevokeResult(revoked=revoked)


@router.delete("/api/auth/sessions/{session_id}", status_code=204)
def revoke_session_by_id(
    session_id: int,
    request: Request,
    db: DB,
    user: CurrentUser,
):
    target = auth.get_user_session(db, user.id, session_id)
    if target is None:
        # Foreign and unknown ids share the 404 so other users' session ids
        # are not probeable.
        raise errors.not_found()
    current_id = getattr(request.state, "session_id", None)
    is_current = target.id == current_id
    auth.revoke_session(db, target)
    audit.info(
        "auth.session.revoked id=%s session=%s current=%s ip=%s",
        user.id,
        session_id,
        is_current,
        client_ip(request),
    )
    resp = Response(status_code=204)
    if is_current:
        # Revoking the session this request rides on is a logout — clear the
        # cookies on the *returned* response so the browser doesn't replay a
        # dead token (headers set on the injected sub-response are not merged
        # when a Response is returned directly).
        clear_session_cookies(resp, request)
    return resp


@router.post("/api/auth/change-password", status_code=204)
def change_password(
    payload: schemas.ChangePasswordRequest,
    request: Request,
    response: Response,
    db: DB,
    user: RawCurrentUser,
):
    skip_verification = user.force_change_password or user.password_hash is None
    if not skip_verification:
        if payload.current_password is None or not auth.verify_password(
            payload.current_password, user.password_hash
        ):
            # No lockout here: the user is authenticated, so this is not a
            # login brute force. A 400 is enough.
            raise HTTPException(status_code=400, detail="current_password_wrong")
        if payload.new_password == payload.current_password:
            raise HTTPException(status_code=400, detail="password_reused")
    crud.set_user_password(db, user, payload.new_password, force_change=False)
    # Invalidate all other sessions of the user: a compromise may be the reason
    # for a password change.
    current_session_id = getattr(request.state, "session_id", None)
    revoked = auth.revoke_all_user_sessions(db, user.id, except_id=current_session_id)
    audit.info(
        "auth.password.change_self id=%s ip=%s revoked_count=%s",
        user.id,
        client_ip(request),
        revoked,
    )
    return Response(status_code=204)
