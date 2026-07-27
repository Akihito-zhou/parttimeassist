from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import create_app, get_user_data_dir


class StorageIsolationTests(unittest.TestCase):
    def test_macos_uses_the_current_users_application_support(self) -> None:
        with (
            patch("app.sys.platform", "darwin"),
            patch("app.Path.home", return_value=Path("/Users/example")),
            patch.dict("app.os.environ", {}, clear=True),
        ):
            data_dir = get_user_data_dir()

        self.assertEqual(data_dir.name, "WorkAssistant")
        self.assertEqual(data_dir.parent.name, "Application Support")
        self.assertEqual(data_dir.parent.parent.name, "Library")

    def test_two_users_get_independent_databases(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            app_alice = create_app(root / "alice" / "work_manager.db")
            app_bob = create_app(root / "bob" / "work_manager.db")

            payload = {
                "work_name": "Alice Job",
                "start_dt": "2026-07-27T09:00",
                "end_dt": "2026-07-27T12:00",
                "break_minutes": 0,
                "weekday_rate": 1200,
                "weekend_rate": 1200,
                "is_vacation": False,
            }

            with app_alice.test_client() as client:
                response = client.post("/api/shifts", json=payload)
                self.assertEqual(response.status_code, 201)
                self.assertEqual(len(client.get("/api/bootstrap").get_json()["shifts"]), 1)

            with app_bob.test_client() as client:
                response = client.get("/api/bootstrap")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.get_json()["shifts"], [])

    def test_2026_income_limits_are_exposed(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            app = create_app(Path(temp_dir) / "work_manager.db")
            with app.test_client() as client:
                summary = client.get("/api/bootstrap").get_json()["summary"]

            self.assertEqual(summary["rules_year"], 2026)
            self.assertEqual(summary["limits"]["resident_tax"], 1_190_000)
            self.assertEqual(summary["limits"]["social_insurance_dependent"], 1_300_000)
            self.assertEqual(summary["limits"]["young_dependent"], 1_500_000)
            self.assertEqual(summary["limits"]["working_student"], 1_630_000)
            self.assertEqual(summary["limits"]["income_tax"], 1_780_000)


if __name__ == "__main__":
    unittest.main()
