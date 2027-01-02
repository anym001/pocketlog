"""The app's own session auth.

Keeps password hashing, session tokens, CSRF tokens and the brute-force backoff
behind one small interface, so the routers and ``crud`` stay lean.

Threat model: see the auth section in ``CLAUDE.md``. In short:
- PocketLog authenticates its own accounts. A forward-auth proxy in front of it
  (e.g. Authentik) is optional, protects the domain only and signs nobody in
  here.
- The app session is an HttpOnly cookie holding an opaque token. The database
  stores only its SHA-256 hash, so a database leak can't be turned into a
  session hijack.
- CSRF protection is a double-submit cookie. The CSRF token is NOT HttpOnly: JS
  reads it from the cookie and sends it back as the ``X-CSRF-Token`` header on
  every non-GET request.
"""

from __future__ import annotations

import hashlib
import hmac
import math
import os
import secrets
from datetime import UTC, datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHash, VerificationError, VerifyMismatchError
from sqlalchemy import delete, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session as DbSession

from . import models
from .constants import LOCKOUT_MAX_SECONDS, LOCKOUT_THRESHOLD
from .db_retry import is_retryable_operational_error

# ---------------------------------------------------------------------
# Password hashing
# ---------------------------------------------------------------------

# Library defaults. argon2-cffi keeps them conservative; when they are raised,
# ``maybe_rehash_password`` moves existing hashes over at the next login.
_hasher = PasswordHasher()

# Constant hash for login attempts against unknown users. Without this dummy
# verify the "user exists" path would be visibly slower (Argon2 takes about 50
# ms, the "no user" path under 1 ms), which makes username enumeration via
# timing trivial. Created once at module import; its content is irrelevant.
_DUMMY_PASSWORD_HASH = _hasher.hash(
    "dummy-password-never-matched-by-real-users-" + secrets.token_hex(16)
)


def hash_password(plain: str) -> str:
    """Argon2id hash including the embedded salt and parameters."""
    return _hasher.hash(plain)


def verify_password(plain: str, hashed: str | None) -> bool:
    """Verify a password. Returns ``False`` for every failure (NULL hash,
    malformed hash, mismatch). Never raises."""
    if hashed is None:
        return False
    try:
        _hasher.verify(hashed, plain)
        return True
    except (VerifyMismatchError, VerificationError, InvalidHash):
        return False


def maybe_rehash_password(db: DbSession, user: models.User, plain: str) -> bool:
    """Transparent hash upgrade after a *successful* verify.

    ``check_needs_rehash`` compares the parameters embedded in the hash
    (time/memory cost, parallelism, salt/hash length) with the current library
    defaults. When argon2-cffi raises its defaults, existing hashes move to the
    new cost at the next login; without this hook they would keep the old one
    forever. Only here is the plaintext password legitimately available.
    Returns whether the password was rehashed.
    """
    if user.password_hash is None:
        return False
    try:
        if not _hasher.check_needs_rehash(user.password_hash):
            return False
    except InvalidHash:
        # verify_password would already have rejected a malformed hash; this is
        # defensive, so housekeeping can never fail the login.
        return False
    user.password_hash = _hasher.hash(plain)
    db.commit()
    return True


def verify_password_dummy() -> None:
    """Constant-time Argon2 verify against a dummy hash. Called for login
    attempts against unknown users, so that path costs as much time as the real
    verify."""
    try:
        _hasher.verify(_DUMMY_PASSWORD_HASH, "definitely-not-a-real-password")
    except (VerifyMismatchError, VerificationError, InvalidHash):
        # Expected: the dummy hash never matches.
        pass


# ---------------------------------------------------------------------
# Session tokens
# ---------------------------------------------------------------------


def generate_session_token() -> tuple[str, str]:
    """Create a session token. Returns ``(plain, sha256_hex)``.

    ``plain`` goes into the client's HttpOnly cookie, ``sha256_hex`` into the
    database. After a database leak an attacker can't recover the plaintext
    token from the hash (preimage resistance).
    """
    plain = secrets.token_urlsafe(32)  # 32 random bytes → 43 url-safe chars
    digest = hashlib.sha256(plain.encode("ascii")).hexdigest()
    return plain, digest


def hash_session_token(plain: str) -> str:
    return hashlib.sha256(plain.encode("ascii")).hexdigest()


def generate_csrf_token() -> str:
    return secrets.token_hex(32)


def constant_time_eq(a: str, b: str) -> bool:
    return hmac.compare_digest(a, b)


# ---------------------------------------------------------------------
# Session lifetimes
# ---------------------------------------------------------------------


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        v = int(raw)
        return v if v > 0 else default
    except ValueError:
        return default


SESSION_LIFETIME_HOURS = _env_int("SESSION_LIFETIME_HOURS", 24)
SESSION_REMEMBER_DAYS = _env_int("SESSION_REMEMBER_DAYS", 30)
SESSION_ABSOLUTE_DAYS = _env_int("SESSION_ABSOLUTE_DAYS", 7)
SESSION_REMEMBER_ABSOLUTE_DAYS = _env_int("SESSION_REMEMBER_ABSOLUTE_DAYS", 90)

# Write damper for the sliding refresh: ``last_seen_at`` is only updated after
# ≥ 5 minutes of inactivity. Avoids one database write per request while a tab
# is active.
REFRESH_GRACE_SECONDS = 5 * 60


def _utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def _sliding_lifetime(remember_me: bool) -> timedelta:
    if remember_me:
        return timedelta(days=SESSION_REMEMBER_DAYS)
    return timedelta(hours=SESSION_LIFETIME_HOURS)


def _absolute_lifetime(remember_me: bool) -> timedelta:
    if remember_me:
        return timedelta(days=SESSION_REMEMBER_ABSOLUTE_DAYS)
    return timedelta(days=SESSION_ABSOLUTE_DAYS)


def cookie_max_age_seconds(
    remember_me: bool, expires_at: datetime | None = None
) -> int:
    """Cookie Max-Age: the sliding lifetime, but never past the session's
    own ``expires_at`` (which the absolute cap bounds). The frontend reads
    the CSRF cookie's presence as "this browser still holds a session"
    (instant start), so the cookies must not outlive the server session."""
    sliding = int(_sliding_lifetime(remember_me).total_seconds())
    if expires_at is None:
        return sliding
    left = math.ceil((expires_at - _utcnow()).total_seconds())
    return max(0, min(sliding, left))


def create_session(
    db: DbSession,
    user: models.User,
    *,
    remember_me: bool,
    user_agent: str | None,
) -> tuple[models.Session, str]:
    """Create a session row and return it with the plaintext token. The caller
    sets the cookie."""
    plain, digest = generate_session_token()
    now = _utcnow()
    session = models.Session(
        user_id=user.id,
        token_hash=digest,
        csrf_token=generate_csrf_token(),
        created_at=now,
        last_seen_at=now,
        expires_at=now + _sliding_lifetime(remember_me),
        absolute_expires_at=now + _absolute_lifetime(remember_me),
        remember_me=remember_me,
        user_agent=(user_agent or "")[:255] or None,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session, plain


def get_session_by_token(db: DbSession, plain_token: str) -> models.Session | None:
    """Look up a session by cookie value. Returns valid (unexpired) sessions
    only; expired ones are dropped right here, so the ``sessions`` table
    doesn't grow unnoticed."""
    if not plain_token:
        return None
    digest = hash_session_token(plain_token)
    session = db.scalar(
        select(models.Session).where(models.Session.token_hash == digest)
    )
    if session is None:
        return None
    now = _utcnow()
    if session.absolute_expires_at <= now or session.expires_at <= now:
        # Clean up right away, so the next lookup finds nothing and the
        # periodic cleanup has less to do.
        db.delete(session)
        db.commit()
        return None
    return session


def refresh_session_if_needed(db: DbSession, session: models.Session) -> bool:
    """Sliding refresh with a 5-minute damper, bounded by the absolute expiry.
    Returns whether ``expires_at`` changed, so the caller knows whether to send
    a new ``Set-Cookie``."""
    now = _utcnow()
    if (now - session.last_seen_at).total_seconds() < REFRESH_GRACE_SECONDS:
        return False
    session.last_seen_at = now
    new_expires = min(
        now + _sliding_lifetime(session.remember_me),
        session.absolute_expires_at,
    )
    changed = new_expires != session.expires_at
    if changed:
        session.expires_at = new_expires
    try:
        db.commit()
    except OperationalError as exc:
        # Best-effort sliding refresh. This UPDATE targets the caller's own
        # session row and runs on *every* request, so under a burst of
        # concurrent requests — the offline outbox reconnecting and replaying
        # queued writes is the classic trigger — an optimistic-locking engine
        # (Galera and friends) can raise a transient row-conflict (1020) here.
        # Housekeeping must never fail the request: skip this refresh, keep
        # the still-valid session, and let the next request try again. A real
        # (non-transient) DB error still propagates.
        if not is_retryable_operational_error(exc):
            raise
        db.rollback()
        return False
    return changed


def list_user_sessions(db: DbSession, user_id: int) -> list[models.Session]:
    """All unexpired sessions of a user, most recent activity first. Expired
    rows are filtered out, not deleted: that is left to the damped cleanup and
    the lookup."""
    now = _utcnow()
    return list(
        db.scalars(
            select(models.Session)
            .where(
                models.Session.user_id == user_id,
                models.Session.expires_at > now,
                models.Session.absolute_expires_at > now,
            )
            .order_by(models.Session.last_seen_at.desc(), models.Session.id.desc())
        )
    )


def get_user_session(
    db: DbSession, user_id: int, session_id: int
) -> models.Session | None:
    """User-scoped lookup of a single session row (for self-service revoke).
    Foreign ids return None, the same 404 path as an unknown one, so the
    existence of other users' sessions doesn't leak."""
    session = db.get(models.Session, session_id)
    if session is None or session.user_id != user_id:
        return None
    return session


def revoke_session(db: DbSession, session: models.Session) -> None:
    db.delete(session)
    db.commit()


def revoke_all_user_sessions(
    db: DbSession, user_id: int, *, except_id: int | None = None
) -> int:
    """Delete all sessions of a user. Called on password change and on admin
    actions (deactivate, password reset, delete)."""
    stmt = delete(models.Session).where(models.Session.user_id == user_id)
    if except_id is not None:
        stmt = stmt.where(models.Session.id != except_id)
    result = db.execute(stmt)
    db.commit()
    return result.rowcount or 0


def cleanup_expired_sessions(db: DbSession) -> int:
    """Delete expired sessions. Best-effort housekeeping."""
    now = _utcnow()
    result = db.execute(delete(models.Session).where(models.Session.expires_at <= now))
    db.commit()
    return result.rowcount or 0


# An expired session is also pruned lazily the moment it's looked up again
# (get_session_by_token), but a device that's simply never used again would
# otherwise sit in the table forever. There's no separate cron/scheduler in
# this deployment (single container, see CLAUDE.md), so this runs
# opportunistically on the request path instead — damped like the sliding
# refresh above, so it's one DELETE per process per interval, not per request.
SESSION_CLEANUP_INTERVAL_SECONDS = 60 * 60
_last_session_cleanup_at: datetime | None = None


def maybe_cleanup_expired_sessions(db: DbSession) -> int:
    """Runs ``cleanup_expired_sessions`` at most once per
    ``SESSION_CLEANUP_INTERVAL_SECONDS`` for this process."""
    global _last_session_cleanup_at
    now = _utcnow()
    if (
        _last_session_cleanup_at is not None
        and (now - _last_session_cleanup_at).total_seconds()
        < SESSION_CLEANUP_INTERVAL_SECONDS
    ):
        return 0
    _last_session_cleanup_at = now
    return cleanup_expired_sessions(db)


# ---------------------------------------------------------------------
# Brute-force backoff
# ---------------------------------------------------------------------

# Brute-force backoff knobs (LOCKOUT_THRESHOLD / LOCKOUT_MAX_SECONDS) live in
# app.constants and are imported at the top of this module.


def current_lockout_seconds(user: models.User) -> int | None:
    """Seconds the login stays blocked for this user. ``None`` if not locked,
    otherwise the time left in seconds (≥ 1)."""
    if user.lockout_until is None:
        return None
    remaining = (user.lockout_until - _utcnow()).total_seconds()
    if remaining <= 0:
        return None
    return max(1, int(remaining))


def record_failed_login(db: DbSession, user: models.User) -> int | None:
    """Increase the failure counter and set a new lockout if due. Returns the
    lockout in seconds if one is active now, otherwise ``None``."""
    user.failed_login_count = (user.failed_login_count or 0) + 1
    n = user.failed_login_count
    if n >= LOCKOUT_THRESHOLD:
        # Exponential backoff: 5 → 1s, 6 → 2s, … 11+ → 60s cap.
        seconds = min(LOCKOUT_MAX_SECONDS, 2 ** (n - LOCKOUT_THRESHOLD))
        user.lockout_until = _utcnow() + timedelta(seconds=seconds)
        db.commit()
        return seconds
    db.commit()
    return None


def clear_failed_login(db: DbSession, user: models.User) -> None:
    if user.failed_login_count or user.lockout_until:
        user.failed_login_count = 0
        user.lockout_until = None
        db.commit()
