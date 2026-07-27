from __future__ import annotations

import os
import shutil
import sqlite3
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from flask import Flask, current_app, g, jsonify, render_template, request


BASE_DIR = Path(__file__).resolve().parent
RESOURCE_DIR = Path(getattr(sys, "_MEIPASS", BASE_DIR))
LEGACY_DB_PATH = BASE_DIR / "work_manager.db"
APP_DATA_FOLDER = "WorkAssistant"
RESIDENT_TAX_LIMIT_2026 = 1_190_000
SOCIAL_INSURANCE_DEPENDENT_LIMIT = 1_300_000
YOUNG_DEPENDENT_LIMIT = 1_500_000
WORKING_STUDENT_LIMIT_2026 = 1_630_000
INCOME_TAX_LIMIT_2026 = 1_780_000


def get_user_data_dir() -> Path:
    """Return a private, persistent data directory for the current OS user."""
    override = os.environ.get("WORK_ASSISTANT_DATA_DIR")
    if override:
        return Path(override).expanduser().resolve()

    if sys.platform == "win32":
        local_app_data = os.environ.get("LOCALAPPDATA")
        base_dir = Path(local_app_data) if local_app_data else Path.home() / "AppData" / "Local"
    elif sys.platform == "darwin":
        base_dir = Path.home() / "Library" / "Application Support"
    else:
        xdg_data_home = os.environ.get("XDG_DATA_HOME")
        base_dir = Path(xdg_data_home) if xdg_data_home else Path.home() / ".local" / "share"

    return base_dir / APP_DATA_FOLDER


def get_default_database_path() -> Path:
    return get_user_data_dir() / "work_manager.db"


DEFAULT_DB_PATH = get_default_database_path()


def round2(value: float | int) -> float:
    return float(f"{float(value):.2f}")


def connect_db(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    return conn


def ensure_database(db_path: Path) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = connect_db(db_path)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS shifts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            work_name TEXT NOT NULL,
            start_dt TEXT NOT NULL,
            end_dt TEXT NOT NULL,
            hours REAL NOT NULL,
            earnings REAL NOT NULL,
            is_vacation INTEGER NOT NULL DEFAULT 0,
            break_minutes INTEGER NOT NULL DEFAULT 0,
            hourly_rate REAL NOT NULL DEFAULT 0,
            weekday_rate REAL NOT NULL DEFAULT 0,
            weekend_rate REAL NOT NULL DEFAULT 0
        )
        """
    )

    columns = {row["name"] for row in conn.execute("PRAGMA table_info(shifts)").fetchall()}
    if "break_minutes" not in columns:
        conn.execute("ALTER TABLE shifts ADD COLUMN break_minutes INTEGER")
    if "hourly_rate" not in columns:
        conn.execute("ALTER TABLE shifts ADD COLUMN hourly_rate REAL")
    if "weekday_rate" not in columns:
        conn.execute("ALTER TABLE shifts ADD COLUMN weekday_rate REAL")
    if "weekend_rate" not in columns:
        conn.execute("ALTER TABLE shifts ADD COLUMN weekend_rate REAL")

    conn.execute(
        """
        UPDATE shifts
        SET break_minutes = CASE
            WHEN break_minutes IS NULL THEN CAST(
                MAX(
                    0,
                    ROUND((((julianday(end_dt) - julianday(start_dt)) * 24) - hours) * 60)
                ) AS INTEGER
            )
            ELSE break_minutes
        END
        """
    )
    conn.execute(
        """
        UPDATE shifts
        SET hourly_rate = CASE
            WHEN hourly_rate IS NULL OR hourly_rate = 0 THEN
                CASE WHEN hours > 0 THEN earnings / hours ELSE 0 END
            ELSE hourly_rate
        END
        """
    )
    conn.execute(
        """
        UPDATE shifts
        SET weekday_rate = CASE
            WHEN weekday_rate IS NULL OR weekday_rate = 0 THEN
                CASE
                    WHEN hourly_rate IS NOT NULL AND hourly_rate > 0 THEN hourly_rate
                    WHEN hours > 0 THEN earnings / hours
                    ELSE 0
                END
            ELSE weekday_rate
        END
        """
    )
    conn.execute(
        """
        UPDATE shifts
        SET weekend_rate = CASE
            WHEN weekend_rate IS NULL OR weekend_rate = 0 THEN
                CASE
                    WHEN hourly_rate IS NOT NULL AND hourly_rate > 0 THEN hourly_rate
                    WHEN hours > 0 THEN earnings / hours
                    ELSE 0
                END
            ELSE weekend_rate
        END
        """
    )
    conn.execute("UPDATE shifts SET break_minutes = 0 WHERE break_minutes IS NULL")
    conn.execute("UPDATE shifts SET hourly_rate = 0 WHERE hourly_rate IS NULL")
    conn.execute("UPDATE shifts SET weekday_rate = 0 WHERE weekday_rate IS NULL")
    conn.execute("UPDATE shifts SET weekend_rate = 0 WHERE weekend_rate IS NULL")
    conn.commit()
    conn.close()


def create_app(database_path: Path | None = None) -> Flask:
    resolved_db_path = Path(database_path) if database_path is not None else DEFAULT_DB_PATH

    # Preserve data from the old source-folder layout for the project owner.
    # Frozen builds never contain the legacy database, so recipients start empty.
    if (
        database_path is None
        and not getattr(sys, "frozen", False)
        and not resolved_db_path.exists()
        and LEGACY_DB_PATH.exists()
        and LEGACY_DB_PATH.resolve() != resolved_db_path.resolve()
    ):
        resolved_db_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(LEGACY_DB_PATH, resolved_db_path)

    app = Flask(
        __name__,
        template_folder=str(RESOURCE_DIR / "templates"),
        static_folder=str(RESOURCE_DIR / "static"),
    )
    app.config["DATABASE"] = str(resolved_db_path)

    ensure_database(Path(app.config["DATABASE"]))

    @app.teardown_appcontext
    def close_db(_: BaseException | None) -> None:
        db = g.pop("db", None)
        if db is not None:
            db.close()

    @app.get("/")
    def index():
        return render_template("index.html")

    @app.get("/api/bootstrap")
    def bootstrap():
        shifts = fetch_shifts()
        return jsonify(
            {
                "today": date.today().isoformat(),
                "summary": build_summary(shifts),
                "template": get_default_template(shifts),
                "shifts": shifts,
            }
        )

    @app.post("/api/shifts")
    def create_shift():
        payload = request.get_json(silent=True) or {}
        normalized = normalize_shift_payload(payload)
        shift_id = insert_shift(normalized)
        return (
            jsonify(
                {
                    "message": "排班已创建。",
                    "shift": fetch_shift_or_404(shift_id),
                }
            ),
            201,
        )

    @app.put("/api/shifts/<int:shift_id>")
    def update_shift(shift_id: int):
        payload = request.get_json(silent=True) or {}
        normalized = normalize_shift_payload(payload, exclude_shift_id=shift_id)
        save_shift(shift_id, normalized)
        return jsonify({"message": "排班已更新。", "shift": fetch_shift_or_404(shift_id)})

    @app.delete("/api/shifts/<int:shift_id>")
    def delete_shift(shift_id: int):
        db = get_db()
        deleted = db.execute("DELETE FROM shifts WHERE id = ?", (shift_id,)).rowcount
        db.commit()
        if deleted == 0:
            return api_error("未找到要删除的排班。", 404)
        return jsonify({"message": "排班已删除。"})

    register_error_handlers(app)
    return app


def get_db() -> sqlite3.Connection:
    if "db" not in g:
        g.db = connect_db(Path(current_app.config["DATABASE"]))
    return g.db


def api_error(message: str, status_code: int = 400):
    return jsonify({"message": message}), status_code


def parse_datetime_value(value: Any) -> datetime:
    if not isinstance(value, str) or not value.strip():
        raise ValueError("请提供有效的日期时间。")

    try:
        return datetime.fromisoformat(value)
    except ValueError as exc:
        raise ValueError("日期时间格式不正确。") from exc


def serialize_shift(row: sqlite3.Row) -> dict[str, Any]:
    start_dt = datetime.fromisoformat(row["start_dt"])
    end_dt = datetime.fromisoformat(row["end_dt"])
    return {
        "id": int(row["id"]),
        "work_name": row["work_name"],
        "start_dt": start_dt.isoformat(timespec="minutes"),
        "end_dt": end_dt.isoformat(timespec="minutes"),
        "hours": round2(float(row["hours"])),
        "earnings": round2(float(row["earnings"])),
        "break_minutes": int(row["break_minutes"] or 0),
        "hourly_rate": round2(float(row["hourly_rate"] or 0)),
        "weekday_rate": round2(float(row["weekday_rate"] or 0)),
        "weekend_rate": round2(float(row["weekend_rate"] or 0)),
        "is_vacation": bool(row["is_vacation"]),
    }


def fetch_shifts() -> list[dict[str, Any]]:
    rows = get_db().execute("SELECT * FROM shifts ORDER BY start_dt").fetchall()
    return [serialize_shift(row) for row in rows]


def fetch_shift_or_404(shift_id: int) -> dict[str, Any]:
    row = get_db().execute("SELECT * FROM shifts WHERE id = ?", (shift_id,)).fetchone()
    if row is None:
        raise LookupError("未找到对应排班。")
    return serialize_shift(row)


def get_default_template(shifts: list[dict[str, Any]]) -> dict[str, Any]:
    if shifts:
        latest = shifts[-1]
        latest_start = datetime.fromisoformat(latest["start_dt"])
        latest_end = datetime.fromisoformat(latest["end_dt"])
        return {
            "work_name": latest["work_name"],
            "start_time": latest_start.strftime("%H:%M"),
            "end_time": latest_end.strftime("%H:%M"),
            "break_minutes": latest["break_minutes"],
            "weekday_rate": int(round(latest["weekday_rate"])),
            "weekend_rate": int(round(latest["weekend_rate"])),
            "is_vacation": latest["is_vacation"],
        }

    return {
        "work_name": "便利店",
        "start_time": "09:00",
        "end_time": "17:00",
        "break_minutes": 45,
        "weekday_rate": 1100,
        "weekend_rate": 1100,
        "is_vacation": False,
    }


def build_summary(shifts: list[dict[str, Any]]) -> dict[str, Any]:
    total_earned = round2(sum(float(shift["earnings"]) for shift in shifts))

    limits = {
        "resident_tax": RESIDENT_TAX_LIMIT_2026,
        "social_insurance_dependent": SOCIAL_INSURANCE_DEPENDENT_LIMIT,
        "young_dependent": YOUNG_DEPENDENT_LIMIT,
        "working_student": WORKING_STUDENT_LIMIT_2026,
        "income_tax": INCOME_TAX_LIMIT_2026,
    }
    today = date.today()
    days_left = max(1, (date(today.year, 12, 31) - today).days + 1)
    remaining = {name: round2(limit - total_earned) for name, limit in limits.items()}
    daily_target_resident_tax = max(0.0, remaining["resident_tax"] / days_left)

    return {
        "total_earned": total_earned,
        "rules_year": 2026,
        "limits": limits,
        "remaining": remaining,
        "daily_target_resident_tax": round2(daily_target_resident_tax),
        "shift_count": len(shifts),
    }


def calculate_duration_hours(start_dt: datetime, end_dt: datetime, break_minutes: int) -> float:
    return (end_dt - start_dt).total_seconds() / 3600 - (break_minutes / 60)


def resolve_hourly_rate(start_dt: datetime, weekday_rate: float, weekend_rate: float) -> float:
    return weekend_rate if start_dt.weekday() >= 5 else weekday_rate


def calculate_max_weekly_hours(
    start_dt: datetime, new_hours: float, is_new_vacation: bool, exclude_shift_id: int | None = None
) -> tuple[float, tuple[date, date], float, tuple[date, date]]:
    db = get_db()
    params: list[Any] = []
    query = "SELECT id, start_dt, hours, is_vacation FROM shifts"
    if exclude_shift_id is not None:
        query += " WHERE id != ?"
        params.append(exclude_shift_id)

    rows = db.execute(query, params).fetchall()
    new_date = start_dt.date()

    max_total = 0.0
    max_non_vacation = 0.0
    max_window_total = (new_date, new_date)
    max_window_non_vac = (new_date, new_date)

    for days_back in range(7):
        window_start = new_date - timedelta(days=days_back)
        window_end = window_start + timedelta(days=6)

        total = new_hours
        non_vacation_total = 0.0 if is_new_vacation else new_hours

        for row in rows:
            shift_date = datetime.fromisoformat(row["start_dt"]).date()
            if window_start <= shift_date <= window_end:
                total += float(row["hours"])
                if not row["is_vacation"]:
                    non_vacation_total += float(row["hours"])

        if total > max_total:
            max_total = total
            max_window_total = (window_start, window_end)

        if non_vacation_total > max_non_vacation:
            max_non_vacation = non_vacation_total
            max_window_non_vac = (window_start, window_end)

    return max_total, max_window_total, max_non_vacation, max_window_non_vac


def calculate_daily_hours(
    start_dt: datetime, new_hours: float, exclude_shift_id: int | None = None
) -> float:
    db = get_db()
    params: list[Any] = [start_dt.date().isoformat()]
    query = "SELECT hours FROM shifts WHERE substr(start_dt, 1, 10) = ?"
    if exclude_shift_id is not None:
        query += " AND id != ?"
        params.append(exclude_shift_id)

    rows = db.execute(query, params).fetchall()
    return new_hours + sum(float(row["hours"]) for row in rows)


def normalize_shift_payload(
    payload: dict[str, Any], exclude_shift_id: int | None = None
) -> dict[str, Any]:
    try:
        work_name = str(payload.get("work_name", "")).strip()
        start_dt = parse_datetime_value(payload.get("start_dt"))
        end_dt = parse_datetime_value(payload.get("end_dt"))
        break_minutes = int(payload.get("break_minutes", 0))
        weekday_rate = float(payload.get("weekday_rate", payload.get("hourly_rate", 0)))
        weekend_rate = float(payload.get("weekend_rate", payload.get("hourly_rate", 0)))
        is_vacation = bool(payload.get("is_vacation", False))
    except (TypeError, ValueError) as exc:
        raise ValueError(str(exc)) from exc

    if not work_name:
        raise ValueError("工作地点不能为空。")
    if end_dt <= start_dt:
        raise ValueError("结束时间必须晚于开始时间。")
    if start_dt.date() != end_dt.date():
        raise ValueError("当前版本仅支持单日排班，请将开始和结束时间放在同一天。")
    if break_minutes < 0:
        raise ValueError("休息时间不能小于 0。")
    if weekday_rate < 0 or weekend_rate < 0:
        raise ValueError("平日和双休日时薪都不能小于 0。")

    hours = calculate_duration_hours(start_dt, end_dt, break_minutes)
    if hours <= 0:
        raise ValueError("扣除休息时间后，工时必须大于 0。")

    hourly_rate = resolve_hourly_rate(start_dt, weekday_rate, weekend_rate)

    daily_total = calculate_daily_hours(start_dt, hours, exclude_shift_id=exclude_shift_id)
    if daily_total > 8:
        raise ValueError(
            f"{start_dt:%m/%d} 当天累计工时会达到 {daily_total:.1f} 小时，超过单日 8 小时限制。"
        )

    weekly_total, window_total, weekly_non_vac, window_non_vac = calculate_max_weekly_hours(
        start_dt, hours, is_vacation, exclude_shift_id=exclude_shift_id
    )
    if weekly_non_vac > 28:
        raise ValueError(
            f"{window_non_vac[0]:%m/%d} 到 {window_non_vac[1]:%m/%d} 的任意连续 7 天内，非假期累计会达到 "
            f"{weekly_non_vac:.1f} 小时，超过 28 小时限制。"
        )
    if weekly_total > 40:
        raise ValueError(
            f"{window_total[0]:%m/%d} 到 {window_total[1]:%m/%d} 的任意连续 7 天总计会达到 "
            f"{weekly_total:.1f} 小时，超过 40 小时限制。"
        )

    return {
        "work_name": work_name,
        "start_dt": start_dt.isoformat(timespec="minutes"),
        "end_dt": end_dt.isoformat(timespec="minutes"),
        "hours": round2(hours),
        "earnings": round2(hours * hourly_rate),
        "break_minutes": break_minutes,
        "hourly_rate": round2(hourly_rate),
        "weekday_rate": round2(weekday_rate),
        "weekend_rate": round2(weekend_rate),
        "is_vacation": int(is_vacation),
    }


def insert_shift(shift: dict[str, Any]) -> int:
    db = get_db()
    cursor = db.execute(
        """
        INSERT INTO shifts (
            work_name, start_dt, end_dt, hours, earnings,
            is_vacation, break_minutes, hourly_rate, weekday_rate, weekend_rate
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            shift["work_name"],
            shift["start_dt"],
            shift["end_dt"],
            shift["hours"],
            shift["earnings"],
            shift["is_vacation"],
            shift["break_minutes"],
            shift["hourly_rate"],
            shift["weekday_rate"],
            shift["weekend_rate"],
        ),
    )
    db.commit()
    lastrowid = cursor.lastrowid
    if lastrowid is None:
        raise RuntimeError("创建排班失败，数据库没有返回新记录 ID。")
    return int(lastrowid)


def save_shift(shift_id: int, shift: dict[str, Any]) -> None:
    db = get_db()
    updated = db.execute(
        """
        UPDATE shifts
        SET work_name = ?, start_dt = ?, end_dt = ?, hours = ?, earnings = ?,
            is_vacation = ?, break_minutes = ?, hourly_rate = ?, weekday_rate = ?, weekend_rate = ?
        WHERE id = ?
        """,
        (
            shift["work_name"],
            shift["start_dt"],
            shift["end_dt"],
            shift["hours"],
            shift["earnings"],
            shift["is_vacation"],
            shift["break_minutes"],
            shift["hourly_rate"],
            shift["weekday_rate"],
            shift["weekend_rate"],
            shift_id,
        ),
    ).rowcount
    db.commit()
    if updated == 0:
        raise LookupError("未找到要更新的排班。")


def register_error_handlers(app: Flask) -> None:
    @app.errorhandler(ValueError)
    def handle_value_error(error: ValueError):
        if request.path.startswith("/api/"):
            return api_error(str(error), 400)
        raise error

    @app.errorhandler(LookupError)
    def handle_lookup_error(error: LookupError):
        if request.path.startswith("/api/"):
            return api_error(str(error), 404)
        raise error


app = create_app()


if __name__ == "__main__":
    app.run(debug=True)
