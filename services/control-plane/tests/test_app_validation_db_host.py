from app.domain.app_validation import loopback_database_host_issues


def test_loopback_database_host_is_flagged_with_several_servers():
    secrets = {
        "DEFAULT_DB_HOST": "127.0.0.1",
        "ATTENDANCE_DB_HOST": "172.16.1.5",
        "EMAIL_HOST": "localhost",
        "PHD_DB_HOST": "LocalHost",
    }
    issues = loopback_database_host_issues(secrets, 2)
    assert [i.field for i in issues] == ["secrets.DEFAULT_DB_HOST", "secrets.PHD_DB_HOST"]
    assert all(i.severity == "warning" for i in issues)
    assert not any("127.0.0.1" in i.message for i in issues)


def test_single_server_is_never_flagged():
    assert loopback_database_host_issues({"DEFAULT_DB_HOST": "127.0.0.1"}, 1) == []
