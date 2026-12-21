import bcrypt
import pytest

from app.core.security import hash_password, needs_rehash, verify_password
from app.services.auth_service import AuthError, authenticate
from tests.factories import make_user

LONG = "p" * 72 + "-tail-one"


def _legacy_hash(password: str) -> str:
    """What hash_password produced before the pre-hash scheme."""
    return bcrypt.hashpw(password.encode("utf-8")[:72], bcrypt.gensalt()).decode("utf-8")


def test_a_long_password_is_checked_in_full():
    hashed = hash_password(LONG)
    assert verify_password(LONG, hashed)
    assert not verify_password("p" * 72 + "-tail-two", hashed)
    assert not verify_password("p" * 72, hashed)


def test_multibyte_passwords_past_72_bytes_are_checked_in_full():
    password = "é" * 40  # 80 bytes
    hashed = hash_password(password)
    assert verify_password(password, hashed)
    assert not verify_password("é" * 39 + "e", hashed)


def test_new_hashes_are_marked_and_do_not_need_a_rehash():
    hashed = hash_password("short-enough")
    assert hashed.startswith("bcrypt-sha256$")
    assert len(hashed) <= 255  # users.password_hash column
    assert not needs_rehash(hashed)


def test_legacy_short_passwords_still_verify():
    legacy = _legacy_hash("short-enough")
    assert needs_rehash(legacy)
    assert verify_password("short-enough", legacy)
    assert not verify_password("wrong", legacy)


def test_legacy_hash_refuses_a_password_longer_than_72_bytes():
    legacy = _legacy_hash(LONG)  # only ever covered the first 72 bytes
    assert not verify_password(LONG, legacy)
    assert not verify_password("p" * 72 + "anything", legacy)


def test_login_upgrades_a_legacy_hash(db_session):
    user = make_user(db_session, username="legacy-user", password="x")
    user.password_hash = _legacy_hash("legacy-password-1")
    db_session.flush()

    authenticate(db_session, "legacy-user", "legacy-password-1")

    assert user.password_hash.startswith("bcrypt-sha256$")
    assert verify_password("legacy-password-1", user.password_hash)


def test_failed_login_leaves_a_legacy_hash_alone(db_session):
    user = make_user(db_session, username="legacy-user-2", password="x")
    legacy = _legacy_hash("legacy-password-2")
    user.password_hash = legacy
    db_session.flush()

    with pytest.raises(AuthError):
        authenticate(db_session, "legacy-user-2", "not-the-password")

    assert user.password_hash == legacy
