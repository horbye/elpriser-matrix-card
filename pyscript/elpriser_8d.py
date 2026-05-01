import json
from datetime import datetime, timedelta
from pathlib import Path

FILE_PATH = Path("/config/www/community/elpriser-matrix-card/elpriser_8d.json")
ENTITY_ID = "sensor.energi_data_service"
SENSOR_ID = "sensor.elpriser_matrix_view"

KEEP_DAYS = 7
FORECAST_DAYS = 2


def _now():
    return datetime.now().astimezone()


def _load_json():
    if not FILE_PATH.exists():
        return {}
    try:
        return json.loads(FILE_PATH.read_text(encoding="utf-8"))
    except Exception as e:
        log.error(f"Kunne ikke læse {FILE_PATH}: {e}")
        return {}


def _save_json(data):
    FILE_PATH.write_text(
        json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True),
        encoding="utf-8",
    )


def _build_matrix(data):
    parsed = []
    for k, v in data.items():
        if str(k).startswith("_"):
            continue
        try:
            parsed.append((datetime.fromisoformat(str(k)), float(v)))
        except Exception:
            continue

    parsed.sort(key=lambda x: x[0])

    if not parsed:
        return [], []

    unique_dates = sorted({dt.date().isoformat() for dt, _ in parsed})

    price_map = {}
    for dt, price in parsed:
        day = dt.date().isoformat()
        price_map[(day, dt.hour)] = round(price, 2)

    rows = []
    for hour in range(24):
        row_values = {}

        for day in unique_dates:
            price = price_map.get((day, hour))
            if price is not None:
                row_values[day] = price

        rows.append({
            "time": f"{hour:02d}-{hour + 1:02d}" if hour < 23 else "23-24",
            "values": row_values,
        })

    return unique_dates, rows


def _publish_matrix_sensor():
    data = _load_json()
    days, rows = _build_matrix(data)

    state.set(
        SENSOR_ID,
        value=f"{len(days)} dage",
        new_attributes={
            "friendly_name": "Elpriser Matrix View",
            "days": days,
            "rows": rows,
            "source_file": str(FILE_PATH),
            "keep_days": KEEP_DAYS,
            "forecast_days": FORECAST_DAYS,
            "last_data_update": data.get("_last_data_update"),
            "last_publish": _now().isoformat(),
        },
    )

    log.info(f"elpriser_matrix opdateret: {len(days)} dage, {len(rows)} rækker")



def _limit_forecast_rows(rows):
    """
    Limits the forecast to a specific number of days in the future.
    """
    now = _now()
    today = now.date()
    # We want to see data up to FORECAST_DAYS + 1 to ensure 
    # we have coverage right after midnight.
    limit_date = today + timedelta(days=FORECAST_DAYS + 1)

    limited = []
    for row in rows:
        hour_str = row.get("hour")
        if not hour_str:
            continue

        try:
            dt = datetime.fromisoformat(str(hour_str))
            # Keep data if it is within our forecast window
            if dt.date() <= limit_date:
                limited.append(row)
        except Exception:
            continue

    return limited

def _collect_rows(attrs):
    """
    Collects all available rows from the sensor attributes.
    """
    # Priority: raw_today and raw_tomorrow are usually most reliable,
    # then we fill in with the forecast for the following days.
    raw_today = attrs.get("raw_today", []) or []
    raw_tomorrow = attrs.get("raw_tomorrow", []) or []
    forecast = _limit_forecast_rows(attrs.get("forecast", []) or [])

    return raw_today + raw_tomorrow + forecast

def _update_json_from_sensor():
    attrs = state.getattr(ENTITY_ID) or {}
    incoming_rows = _collect_rows(attrs)

    existing = _load_json()
    now = _now()
    
    # We keep KEEP_DAYS in the past, but we want to ensure 
    # we capture the future forecast as well.
    # Midnight cutoff for history:
    history_cutoff = (now - timedelta(days=KEEP_DAYS)).date()

    old_meta_last_update = existing.get("_last_data_update")

    # Clean and keep historical data
    new_prices = {}
    removed_count = 0
    for key, value in existing.items():
        if str(key).startswith("_"):
            continue
        try:
            entry_date = datetime.fromisoformat(str(key)).date()
            if entry_date >= history_cutoff:
                new_prices[str(key)] = float(value)
            else:
                removed_count += 1
        except Exception:
            pass

    # Add new data from sensor (includes today, tomorrow, and forecast)
    added = 0
    for row in incoming_rows:
        hour = row.get("hour")
        price = row.get("price")
        if hour and price is not None:
            new_prices[str(hour)] = float(price)
            added += 1

    # Check if data changed to update timestamp
    data_changed = len(new_prices) != len(existing) # Simplified check
    data_to_save = dict(new_prices)

    if data_changed:
        data_to_save["_last_data_update"] = now.isoformat()
    elif old_meta_last_update:
        data_to_save["_last_data_update"] = old_meta_last_update

    _save_json(data_to_save)
    log.info(f"Update: Saved {len(new_prices)} prices. Forecast included.")    

@service
def save_elpriser_8d():
    _update_json_from_sensor()
    _publish_matrix_sensor()


@service
def reload_elpriser_matrix():
    _publish_matrix_sensor()


@time_trigger("startup")
def init_elpriser_matrix():
    task.sleep(5)
    _publish_matrix_sensor()