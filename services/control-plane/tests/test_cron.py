from datetime import UTC, datetime

import pytest

from app.core.cron import CronError, CronSchedule, next_runs


def at(*args):
    return datetime(*args, tzinfo=UTC)


def test_every_minute_fires_on_the_next_minute():
    assert CronSchedule("* * * * *").next_after(at(2026, 10, 8, 9, 30, 15)) == at(
        2026, 10, 8, 9, 31
    )


def test_a_time_that_already_passed_today_rolls_to_tomorrow():
    assert CronSchedule("30 2 * * *").next_after(at(2026, 10, 8, 9, 0)) == at(2026, 10, 9, 2, 30)


def test_strictly_after_never_returns_the_same_minute():
    assert CronSchedule("0 9 * * *").next_after(at(2026, 10, 8, 9, 0)) == at(2026, 10, 9, 9, 0)


def test_steps_ranges_and_lists():
    schedule = CronSchedule("*/15 8-10,20 * * *")
    assert schedule.minutes == {0, 15, 30, 45}
    assert schedule.hours == {8, 9, 10, 20}
    assert schedule.next_after(at(2026, 1, 1, 10, 50)) == at(2026, 1, 1, 20, 0)


def test_weekdays_by_name_and_number_with_sunday_as_zero_or_seven():
    # 2026-10-08 is a Thursday.
    assert CronSchedule("0 6 * * mon-fri").next_after(at(2026, 10, 8, 7, 0)) == at(
        2026, 10, 9, 6, 0
    )
    assert CronSchedule("0 6 * * sun").next_after(at(2026, 10, 8, 7, 0)) == at(2026, 10, 11, 6, 0)
    assert CronSchedule("0 6 * * 7").weekdays == {0}
    assert CronSchedule("0 6 * * 0").weekdays == {0}


def test_day_of_month_or_weekday_when_both_are_restricted():
    # 1st of the month OR any Monday, like classic cron.
    schedule = CronSchedule("0 0 1 * mon")
    assert schedule.next_after(at(2026, 10, 8, 0, 0)) == at(2026, 10, 12, 0, 0)  # the Monday
    assert schedule.next_after(at(2026, 10, 30, 0, 0)) == at(2026, 11, 1, 0, 0)  # the 1st


def test_month_names_and_year_rollover():
    assert CronSchedule("0 0 1 jan *").next_after(at(2026, 10, 8)) == at(2027, 1, 1)


def test_time_zones_shift_the_result_into_utc():
    # 02:30 in Kolkata (UTC+5:30) is 21:00 UTC the previous day.
    assert CronSchedule("30 2 * * *").next_after(at(2026, 10, 8, 12, 0), "Asia/Kolkata") == at(
        2026, 10, 8, 21, 0
    )


def test_next_runs_lists_consecutive_times():
    runs = next_runs("0 */6 * * *", at(2026, 10, 8, 1, 0), count=3)
    assert runs == [at(2026, 10, 8, 6), at(2026, 10, 8, 12), at(2026, 10, 8, 18)]


@pytest.mark.parametrize(
    "expression",
    [
        "",
        "* * * *",
        "* * * * * *",
        "61 * * * *",
        "* 24 * * *",
        "* * 0 * *",
        "* * * 13 *",
        "a * * * *",
        "*/0 * * * *",
        "5-1 * * * *",
        "* * * * mondayish",
        "1,,2 * * * *",
    ],
)
def test_invalid_expressions_are_rejected(expression):
    with pytest.raises(CronError):
        CronSchedule(expression)


def test_a_schedule_that_never_fires_is_reported():
    with pytest.raises(CronError, match="never fires"):
        CronSchedule("0 0 31 2 *").next_after(at(2026, 1, 1))
