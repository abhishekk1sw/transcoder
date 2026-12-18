"""Thin MySQL layer. All queries are parameterised."""
from __future__ import annotations

from contextlib import contextmanager
from typing import Any, Iterator, Optional, Sequence

import mysql.connector

import config


@contextmanager
def connect() -> Iterator[Any]:
    conn = mysql.connector.connect(host=config.DB_HOST, user=config.DB_USER,
                                   password=config.DB_PASSWORD, database=config.DB_NAME)
    try:
        yield conn
    finally:
        conn.close()


def execute(sql: str, params: Sequence = ()) -> int:
    """Run a write query, commit, return affected rows."""
    with connect() as conn:
        cursor = conn.cursor()
        try:
            cursor.execute(sql, tuple(params))
            conn.commit()
            return cursor.rowcount
        finally:
            cursor.close()


def fetch_one(sql: str, params: Sequence = ()) -> Optional[tuple]:
    with connect() as conn:
        cursor = conn.cursor()
        try:
            cursor.execute(sql, tuple(params))
            return cursor.fetchone()
        finally:
            cursor.close()


def fetch_all(sql: str, params: Sequence = ()) -> list:
    with connect() as conn:
        cursor = conn.cursor()
        try:
            cursor.execute(sql, tuple(params))
            return cursor.fetchall()
        finally:
            cursor.close()


def fetch_value(sql: str, params: Sequence = (), default: Any = None) -> Any:
    row = fetch_one(sql, params)
    return row[0] if row and row[0] is not None else default
