"""Next-week preview uses only the requested week and one menu-page request."""

from datetime import datetime
from unittest.mock import Mock
import importlib
from pathlib import Path
import sys
import json
import subprocess

import pytest
import requests

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

checker_module = importlib.import_module("school_lunch_checker")
app_module = importlib.import_module("app")


def response(html):
    return Mock(content=html.encode(), raise_for_status=Mock())


def test_week_menu_reads_all_five_days_once():
    checker = checker_module.LunchMenuChecker()
    rows = "".join(
        f"<tr><th>{day}</th><td>kruh – G</td><td>kosilo {day}</td>"
        "<td>sadje</td></tr>"
        for day in ["PON", "TOR", "SRE", "ČET", "PET"]
    )
    checker.session.get = Mock(
        side_effect=[
            response('<a href="/next">Jedilnik 12.1.–16.1. 2026</a>'),
            response(f"<table>{rows}</table>"),
        ]
    )
    result = checker.get_week_menu(datetime(2026, 1, 12))
    assert result["success"] is True
    assert result["week_start"] == "2026-01-12"
    assert result["week_end"] == "2026-01-16"
    assert len(result["days"]) == 5
    assert all(day["success"] for day in result["days"])
    assert "kosilo PET" in result["days"][4]["menu"]
    assert checker.session.get.call_count == 2


def test_unpublished_week_does_not_use_another_week():
    checker = checker_module.LunchMenuChecker()
    checker.session.get = Mock(
        return_value=response(
            '<a href="/old">Jedilnik 5.1.–9.1. 2026</a>'
            '<a href="/later">Jedilnik 19.1.–23.1. 2026</a>'
            '<a href="/undated">Jedilnik</a>'
        )
    )
    result = checker.get_week_menu(datetime(2026, 1, 12))
    assert result["success"] is False
    assert result["reason"] == "not-published"
    assert checker.session.get.call_count == 1


def test_partial_school_week_marks_missing_days():
    checker = checker_module.LunchMenuChecker()
    checker.session.get = Mock(
        side_effect=[
            response('<a href="/next">Jedilnik 13.1. - 16.1. 2026</a>'),
            response(
                "<table><tr><th>TOR</th><td>kruh</td><td>juha</td>"
                "<td>sadje</td></tr></table>"
            ),
        ]
    )
    result = checker.get_week_menu(datetime(2026, 1, 12))
    assert result["success"] is True
    assert result["days"][0]["success"] is False
    assert result["days"][1]["success"] is True


def test_network_error_is_not_reported_as_unpublished():
    checker = checker_module.LunchMenuChecker()
    checker.session.get = Mock(side_effect=requests.ConnectionError("offline"))
    with pytest.raises(requests.ConnectionError):
        checker.get_week_menu(datetime(2026, 1, 12))


@pytest.mark.parametrize(
    "today, expected",
    [
        ("2026-01-09", datetime(2026, 1, 12)),
        ("2026-01-10", datetime(2026, 1, 12)),
        ("2026-01-11", datetime(2026, 1, 12)),
        ("2026-01-12", datetime(2026, 1, 19)),
        ("2026-12-31", datetime(2027, 1, 4)),
    ],
)
def test_flask_next_week_route(monkeypatch, today, expected):
    checker = Mock()
    checker.get_week_menu.return_value = {"success": True, "days": []}
    monkeypatch.setattr(app_module, "LunchMenuChecker", lambda: checker)
    result = app_module.app.test_client().get(f"/api/menu?week=next&test_date={today}")
    assert result.status_code == 200
    checker.get_week_menu.assert_called_once_with(expected)


@pytest.mark.parametrize("status", [200, 400, 502])
def test_local_timetable_uses_production_parser(monkeypatch, status):
    body = json.dumps({"success": status == 200, "message": "urnik"})
    runner = Mock(
        return_value=Mock(
            stdout=json.dumps(
                {
                    "statusCode": status,
                    "body": body,
                    "headers": {"Content-Type": "application/json"},
                }
            )
        )
    )
    monkeypatch.setattr(app_module.subprocess, "run", runner)
    result = app_module.app.test_client().get(
        "/api/timetable?view=razredi&entity=829882&week=14"
    )
    assert result.status_code == status
    assert result.get_data(as_text=True) == body
    args = runner.call_args.args[0]
    assert args[0] == "node"
    assert args[1].endswith("netlify/functions/timetable.js")
    assert json.loads(args[2]) == {
        "view": "razredi",
        "entity": "829882",
        "week": "14",
    }


def test_local_timetable_timeout(monkeypatch):
    runner = Mock(side_effect=subprocess.TimeoutExpired("node", 40))
    monkeypatch.setattr(app_module.subprocess, "run", runner)
    result = app_module.app.test_client().get("/api/timetable")
    assert result.status_code == 502
    assert result.json["success"] is False
