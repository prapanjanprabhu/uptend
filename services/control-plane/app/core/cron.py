"""A small cron-expression parser for scheduled jobs.

Five fields — minute hour day-of-month month day-of-week — each accepting `*`,
a number, a range `a-b`, a step `*/n` or `a-b/n`, and comma lists. Months and
weekdays may be written as names (jan, mon). Day-of-week is 0-6 with 0 = Sunday
(7 is also accepted for Sunday). As in classic cron, when both day-of-month and
day-of-week are restricted a day matches if EITHER does.

No third-party package: the platform keeps its dependency list short.
"""

from datetime import UTC, datetime, timedelta, tzinfo
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

_MONTHS = {
    name: index
    for index, name in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split(), start=1)
}
_DAYS = {name: index for index, name in enumerate("sun mon tue wed thu fri sat".split())}


class CronError(ValueError):
    """The expression is not a valid cron schedule."""


def zone(name: str) -> tzinfo:
    """A time zone by IANA name ("Asia/Kolkata"). Needs the `tzdata` package on Windows."""
    if name.upper() == "UTC":
        return UTC
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise CronError(f"unknown time zone {name!r}") from exc


def _number(token: str, names: dict[str, int], low: int, high: int, label: str) -> int:
    token = token.strip().lower()
    value = names[token] if token in names else None
    if value is None:
        if not token.isdigit():
            raise CronError(f"{label}: {token!r} is not a number")
        value = int(token)
    if not low <= value <= high:
        raise CronError(f"{label}: {value} is outside {low}-{high}")
    return value


def _field(
    text: str, low: int, high: int, label: str, names: dict[str, int] | None = None
) -> set[int]:
    names = names or {}
    values: set[int] = set()
    for part in text.split(","):
        part = part.strip()
        if not part:
            raise CronError(f"{label}: empty item")
        step = 1
        if "/" in part:
            part, step_text = part.split("/", 1)
            if not step_text.isdigit() or int(step_text) < 1:
                raise CronError(f"{label}: bad step {step_text!r}")
            step = int(step_text)
        if part == "*":
            start, end = low, high
        elif "-" in part:
            a, b = part.split("-", 1)
            start = _number(a, names, low, high, label)
            end = _number(b, names, low, high, label)
            if end < start:
                raise CronError(f"{label}: range {part!r} runs backwards")
        else:
            start = _number(part, names, low, high, label)
            end = high if step > 1 else start
        values.update(range(start, end + 1, step))
    return values


class CronSchedule:
    def __init__(self, expression: str):
        parts = expression.split()
        if len(parts) != 5:
            raise CronError("a schedule needs 5 fields: minute hour day-of-month month day-of-week")
        self.expression = " ".join(parts)
        self.minutes = _field(parts[0], 0, 59, "minute")
        self.hours = _field(parts[1], 0, 23, "hour")
        self.days = _field(parts[2], 1, 31, "day of month")
        self.months = _field(parts[3], 1, 12, "month", _MONTHS)
        weekdays = _field(parts[4], 0, 7, "day of week", {**_DAYS, "7": 7})
        self.weekdays = {0 if d == 7 else d for d in weekdays}
        self._dom_any = parts[2].strip() == "*"
        self._dow_any = parts[4].strip() == "*"

    def _day_matches(self, moment: datetime) -> bool:
        if moment.month not in self.months:
            return False
        dom = moment.day in self.days
        dow = (moment.weekday() + 1) % 7 in self.weekdays  # Python Monday=0 -> cron Sunday=0
        if self._dom_any and self._dow_any:
            return True
        if self._dom_any:
            return dow
        if self._dow_any:
            return dom
        return dom or dow

    def next_after(self, after: datetime, tz: str = "UTC") -> datetime:
        """The first matching minute strictly after `after`, in UTC."""
        local = after.astimezone(zone(tz)).replace(second=0, microsecond=0) + timedelta(minutes=1)
        for _ in range(366 * 5):
            if self._day_matches(local):
                for hour in sorted(self.hours):
                    for minute in sorted(self.minutes):
                        candidate = local.replace(hour=hour, minute=minute)
                        if candidate >= local:
                            return self._to_utc(candidate)
            local = (local + timedelta(days=1)).replace(hour=0, minute=0)
        raise CronError("this schedule never fires (for example 31 February)")

    @staticmethod
    def _to_utc(candidate: datetime) -> datetime:
        return candidate.astimezone(UTC)


def parse(expression: str) -> CronSchedule:
    return CronSchedule(expression)


def next_runs(expression: str, after: datetime, tz: str = "UTC", count: int = 5) -> list[datetime]:
    schedule = CronSchedule(expression)
    runs: list[datetime] = []
    cursor = after
    for _ in range(count):
        cursor = schedule.next_after(cursor, tz)
        runs.append(cursor)
    return runs
