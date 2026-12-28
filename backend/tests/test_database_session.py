import pytest
from concurrent.futures import ThreadPoolExecutor


def _close_session(session):
    try:
        next(session)
    except StopIteration:
        return


def test_overlapping_db_session_uses_distinct_connection_and_commit_hooks():
    from app.database import add_after_commit_hook, db_session

    calls: list[str] = []

    outer = db_session()
    db = next(outer)
    assert add_after_commit_hook(db, lambda: calls.append("outer"))

    inner = db_session()
    inner_db = next(inner)
    assert inner_db is not db
    assert add_after_commit_hook(inner_db, lambda: calls.append("inner"))

    _close_session(inner)
    assert calls == ["inner"]

    _close_session(outer)
    assert calls == ["inner", "outer"]


def test_overlapping_db_session_uses_distinct_connection_and_rollback_hooks():
    from app.database import add_after_rollback_hook, db_session

    calls: list[str] = []

    outer = db_session()
    db = next(outer)
    assert add_after_rollback_hook(db, lambda: calls.append("outer"))

    inner = db_session()
    inner_db = next(inner)
    assert inner_db is not db
    assert add_after_rollback_hook(inner_db, lambda: calls.append("inner"))

    _close_session(inner)
    assert calls == []

    with pytest.raises(RuntimeError):
        outer.throw(RuntimeError("boom"))

    assert calls == ["outer"]


def test_db_session_teardown_can_run_on_different_thread():
    from app.database import _get_db, add_after_commit_hook, db_session

    calls: list[str] = []

    session = db_session()
    db = next(session)
    assert add_after_commit_hook(db, lambda: calls.append("committed"))

    with ThreadPoolExecutor(max_workers=1) as executor:
        executor.submit(_close_session, session).result()

    assert calls == ["committed"]
    assert add_after_commit_hook(db, lambda: calls.append("stale")) is False

    next_session = db_session()
    next_db = next(next_session)
    assert next_db is db
    assert add_after_commit_hook(next_db, lambda: calls.append("next"))
    _close_session(next_session)

    assert _get_db() is db
    assert calls == ["committed", "next"]


def test_open_event_db_is_not_thread_local_session_connection(db):
    from app.database import open_event_db

    event_db = open_event_db()
    try:
        assert event_db is not db
        assert event_db.execute("SELECT 1").fetchone()[0] == 1
    finally:
        event_db.close()


def test_overlapping_cross_thread_teardown_does_not_leave_closed_db_in_local_state():
    from app.database import _get_db, add_after_commit_hook, db_session

    calls: list[str] = []

    outer = db_session()
    outer_db = next(outer)
    inner = db_session()
    inner_db = next(inner)
    assert inner_db is not outer_db

    with ThreadPoolExecutor(max_workers=1) as executor:
        executor.submit(_close_session, inner).result()
        executor.submit(_close_session, outer).result()

    assert add_after_commit_hook(inner_db, lambda: calls.append("stale")) is False

    next_session = db_session()
    next_db = next(next_session)
    assert next_db is outer_db
    assert add_after_commit_hook(next_db, lambda: calls.append("next"))
    _close_session(next_session)

    assert _get_db() is outer_db
    assert calls == ["next"]


def _in_another_thread(call, *args):
    with ThreadPoolExecutor(max_workers=1) as executor:
        return executor.submit(call, *args).result()


def test_hooks_registered_from_another_thread_wait_for_the_end_of_the_session():
    """FastAPI открывает базу в одном потоке пула, а запрос выполняет в другом."""
    from app.database import add_after_commit_hook, add_after_rollback_hook, db_session

    calls: list[str] = []

    def register(db):
        return (
            add_after_commit_hook(db, lambda: calls.append("commit")),
            add_after_rollback_hook(db, lambda: calls.append("rollback")),
        )

    saved = db_session()
    assert _in_another_thread(register, next(saved)) == (True, True)
    assert calls == []
    _close_session(saved)
    assert calls == ["commit"]

    calls.clear()
    failed = db_session()
    assert _in_another_thread(register, next(failed)) == (True, True)
    with pytest.raises(RuntimeError):
        failed.throw(RuntimeError("boom"))
    assert calls == ["rollback"]


def test_connection_does_not_pass_hooks_to_its_next_session():
    from app.database import add_after_commit_hook, add_after_rollback_hook, db_session

    calls: list[str] = []
    first = db_session()
    db = next(first)
    add_after_commit_hook(db, lambda: calls.append("first"))
    _close_session(first)
    assert calls == ["first"]
    assert add_after_commit_hook(db, lambda: calls.append("late")) is False
    assert add_after_rollback_hook(db, lambda: calls.append("late")) is False

    second = db_session()
    assert next(second) is db
    _close_session(second)
    assert calls == ["first"]


def test_connection_outside_a_session_takes_no_hooks(db):
    from app.database import add_after_commit_hook, add_after_rollback_hook, open_event_db

    event_db = open_event_db()
    try:
        for connection in (db, event_db):
            assert add_after_commit_hook(connection, lambda: None) is False
            assert add_after_rollback_hook(connection, lambda: None) is False
    finally:
        event_db.close()


@pytest.mark.parametrize("saved", [True, False])
def test_logins_are_reset_only_when_the_change_from_another_thread_is_saved(saved):
    from app import auth
    from app.database import db_session

    auth._token_epoch_cache[2] = 0
    session = db_session()
    _in_another_thread(auth.bump_token_epoch, next(session), 2)
    assert auth._token_epoch_cache[2] == 0
    assert 2 in auth._token_epoch_dirty_users

    if saved:
        _close_session(session)
    else:
        with pytest.raises(RuntimeError):
            session.throw(RuntimeError("boom"))
    assert (2 in auth._token_epoch_cache) is not saved
    assert 2 not in auth._token_epoch_dirty_users
