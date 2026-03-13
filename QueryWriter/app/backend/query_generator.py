"""
query_generator.py
Converts a join path + column selection into an Oracle SQL SELECT statement.
"""

from typing import Dict, List, Set, Tuple

# ── SQL reserved words we must not use as aliases ────────────────────────────
_SQL_RESERVED: Set[str] = {
    "or", "in", "is", "to", "do", "go", "by", "as", "on", "if", "of", "at",
    "no", "he", "it", "where", "from", "join", "and", "not", "set", "add",
    "all", "any", "end", "for", "key", "new", "row", "top", "use", "out",
    "has", "had", "was", "are", "has", "let", "put", "get",
}


def generate_alias(table_name: str, used_aliases: Set[str]) -> str:
    """
    Create a 2-6 character alias for *table_name*.
    Strategy
    --------
    • Single-word table  → first 2 chars  (e.g. SHIPMENT → sh)
    • Multi-word table   → first char of each part, up to 6
                           (e.g. SHIPMENT_STATUS → ss,  ORDER_MOVEMENT → om)
    Extends the alias if it collides with a SQL keyword or is already taken.
    """
    parts = [p for p in table_name.upper().split("_") if p]

    if len(parts) == 1:
        alias = parts[0][:3].lower()          # up to 3 chars for single-word
    else:
        alias = "".join(p[0].lower() for p in parts)[:6]

    # Minimum 2 characters
    if len(alias) < 2:
        alias = table_name[:4].lower()

    # Resolve reserved-word collision by extending with more table chars
    clean = table_name.lower().replace("_", "")
    attempt = 0
    while alias in _SQL_RESERVED and attempt < 10:
        alias = clean[:len(alias) + 1]
        alias = alias[:6]
        attempt += 1
    if alias in _SQL_RESERVED:
        alias = alias + "t"

    alias = alias[:6]

    # Ensure uniqueness
    base = alias
    counter = 1
    while alias in used_aliases:
        alias = f"{base}{counter}"
        counter += 1

    used_aliases.add(alias)
    return alias


def generate_oracle_query(
    join_path: List[Dict],
    selected_columns: Dict[str, List[str]],
    schema: str = "glogowner",
) -> str:
    """Build an Oracle SQL SELECT statement.

    Parameters
    ----------
    join_path       : ordered list of join steps
                      each step: { from_table, to_table, join_columns: [(fc, tc),...] }
    selected_columns: { TABLE_NAME: [col, ...] }  (keys may be upper or mixed case)
    schema          : Oracle schema owner prefix (default "glogowner")

    Returns
    -------
    Formatted SQL string ending with ";".
    """
    if not join_path:
        return "-- No join path provided."

    # ── Collect ordered table set ────────────────────────────────────────────
    tables_ordered: List[str] = []
    seen: Set[str] = set()

    first = join_path[0]["from_table"].upper()
    tables_ordered.append(first)
    seen.add(first)

    for step in join_path:
        to_t = step["to_table"].upper()
        if to_t not in seen:
            tables_ordered.append(to_t)
            seen.add(to_t)

    # ── Generate aliases ─────────────────────────────────────────────────────
    used_aliases: Set[str] = set()
    aliases: Dict[str, str] = {}
    for t in tables_ordered:
        aliases[t] = generate_alias(t, used_aliases)

    # ── SELECT clause ────────────────────────────────────────────────────────
    # Normalize selected_columns keys to upper case
    sel_cols_upper: Dict[str, List[str]] = {
        k.upper(): v for k, v in selected_columns.items()
    }

    select_lines: List[str] = []
    for t in tables_ordered:
        cols = sel_cols_upper.get(t, [])
        a = aliases[t]
        for col in cols:
            select_lines.append(f"    {a}.{col}")

    if not select_lines:
        # Default: select primary key(s) from each table so query is meaningful
        select_lines = [f"    {aliases[tables_ordered[0]]}.*"]

    # ── FROM clause (first table) ────────────────────────────────────────────
    first_alias = aliases[tables_ordered[0]]
    from_clause = f"    {schema}.{tables_ordered[0]} {first_alias}"

    # ── JOIN clauses ─────────────────────────────────────────────────────────
    join_clauses: List[str] = []
    for step in join_path:
        from_t = step["from_table"].upper()
        to_t = step["to_table"].upper()
        fa = aliases.get(from_t, from_t[:3].lower())
        ta = aliases.get(to_t, to_t[:3].lower())

        join_cols: List = step.get("join_columns", [])
        if not join_cols:
            continue

        conditions: List[str] = []
        for pair in join_cols:
            if isinstance(pair, (list, tuple)) and len(pair) == 2:
                fc, tc = pair
                conditions.append(f"{fa}.{fc} = {ta}.{tc}")

        if not conditions:
            continue

        on_part = ("\n" + " " * 12 + "AND ").join(conditions)
        join_clauses.append(
            f"    JOIN {schema}.{to_t} {ta}\n        ON {on_part}"
        )

    # ── Assemble ─────────────────────────────────────────────────────────────
    parts = ["SELECT"]
    parts.append(",\n".join(select_lines))
    parts.append("FROM")
    parts.append(from_clause)
    parts.extend(join_clauses)
    parts.append(";")

    return "\n".join(parts)
