"""
graph_builder.py
Reads Oracle table JSON data dictionaries and builds a join-relationship graph.
The graph is cached to disk for fast reuse.
"""

import os
import json
import logging
from pathlib import Path
from typing import Dict, List, Any, Optional

logger = logging.getLogger(__name__)

# ── Paths ────────────────────────────────────────────────────────────────────

_HERE = Path(__file__).parent
# Default: three levels up from backend/ → QueryWriter/data_dictionary/json/data_dict
DEFAULT_DATA_DIR = _HERE.parent.parent / "data_dictionary" / "json" / "data_dict"
DATA_DIR = Path(os.environ.get("DATA_DICT_PATH", str(DEFAULT_DATA_DIR)))

DEFAULT_CACHE = _HERE / "data" / "join_graph.json"
GRAPH_CACHE = Path(os.environ.get("GRAPH_CACHE_PATH", str(DEFAULT_CACHE)))

# ── Helpers ──────────────────────────────────────────────────────────────────

def _table_name_from(data: dict, filename: str) -> str:
    name = data.get("table", {}).get("name", "")
    return name.upper() if name else Path(filename).stem.upper()


# ── Core builder ─────────────────────────────────────────────────────────────

def build_graph() -> Dict:
    """Builds a join graph from the JSON data dictionary.

    The process is two-pass:
      1) Read all tables and capture metadata (columns, PKs, FKs, indices)
      2) Create edges between tables (FKs first, then inferred indexed joins)

    This ensures inferred / indexed joins work regardless of file order.
    """
    logger.info("Building graph from %s", DATA_DIR)

    table_meta_map: Dict[str, Dict[str, Any]] = {}
    skip_files = {"index.json", "readme.txt", "index.txt"}

    # ── Pass 1: read metadata from all JSON files ───────────────────────────
    for json_file in sorted(DATA_DIR.glob("*.json")):
        if json_file.name in skip_files:
            continue
        try:
            with open(json_file, "r", encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception as exc:
            logger.warning("Skip %s: %s", json_file.name, exc)
            continue

        table_name = _table_name_from(data, json_file.name)
        table_meta = data.get("table", {})
        schema = table_meta.get("schema", "glogowner")

        columns: List[Dict] = data.get("columns", [])
        primary_keys = [pk["columnName"].upper() for pk in data.get("primaryKey", [])]
        foreign_keys: List[Dict] = data.get("foreignKeys", [])
        child_tables: List[str] = data.get("childTables", [])
        indices: List[Dict] = data.get("indices", [])

        # Index lookup helpers
        indexed_cols: set = set()
        for idx in indices:
            for col_info in idx.get("columnNames", []):
                indexed_cols.add(col_info["name"].upper())

        col_not_null: Dict[str, bool] = {
            c["name"].upper(): not c.get("isNull", True) for c in columns
        }

        table_meta_map[table_name] = {
            "schema": schema,
            "columns": [
                {
                    "name": c["name"],
                    "dataType": c.get("dataType", "VARCHAR2"),
                    "description": c.get("description", ""),
                    "isNull": c.get("isNull", True),
                }
                for c in columns
            ],
            "primary_keys": primary_keys,
            "child_tables": [t.upper() for t in child_tables],
            "indexed_cols": sorted(indexed_cols),
            "foreign_keys": foreign_keys,
            "col_not_null": col_not_null,
        }

    # ── Pass 2: build edges using complete metadata ──────────────────────────
    tables: Dict[str, Any] = {}
    edges: List[Dict] = []
    seen_edges: set = set()           # de-duplicate reverse edges

    # Build a quick lookup: column -> tables where it is a primary key
    pk_index: Dict[str, List[str]] = {}
    for tname, meta in table_meta_map.items():
        for pk in meta.get("primary_keys", []):
            pk_index.setdefault(pk, []).append(tname)

    for table_name, meta in table_meta_map.items():
        tables[table_name] = {
            "schema": meta["schema"],
            "columns": meta["columns"],
            "primary_keys": meta["primary_keys"],
            "child_tables": meta["child_tables"],
            "indexed_cols": meta["indexed_cols"],
            # For runtime decisions: which columns are NOT NULL.
            "col_not_null": col_not_null,
        }

        foreign_keys = meta.get("foreign_keys", [])
        indexed_cols = set(meta.get("indexed_cols", []))
        col_not_null = meta.get("col_not_null", {})

        # ── Edges from foreign keys ──────────────────────────────────────────
        for fk in foreign_keys:
            parent_table = fk.get("parentTableName", "").upper()
            col_relations = fk.get("columnRelation", [])
            if not parent_table or not col_relations:
                continue

            join_cols = [
                (cr["columnName"].upper(), cr["parentColumnName"].upper())
                for cr in col_relations
            ]

            # Weight: improve when FK cols are NOT NULL and/or indexed
            weight = 1.0
            for from_col, _ in join_cols:
                if col_not_null.get(from_col, False):
                    weight = max(0.4, weight - 0.2)
                if from_col in indexed_cols:
                    weight = max(0.3, weight - 0.1)

            fk_name = fk.get("foreignKeyName", "")

            # FK direction: table_name → parent_table (child has the FK)
            edge_key = (table_name, parent_table, fk_name)
            if edge_key not in seen_edges:
                seen_edges.add(edge_key)
                edges.append({
                    "from_table": table_name,
                    "to_table": parent_table,
                    "join_columns": join_cols,
                    "fk_name": fk_name,
                    "type": "fk_to_parent",
                    "weight": round(weight, 3),
                })

            # Reverse: parent_table → table_name
            rev_key = (parent_table, table_name, fk_name + "_rev")
            if rev_key not in seen_edges:
                seen_edges.add(rev_key)
                rev_cols = [(to_col, from_col) for from_col, to_col in join_cols]
                edges.append({
                    "from_table": parent_table,
                    "to_table": table_name,
                    "join_columns": rev_cols,
                    "fk_name": fk_name,
                    "type": "parent_to_child",
                    "weight": round(weight + 0.3, 3),
                })

        # ── Edges from indexed columns matching primary keys (non-FK inferred joins)
        # This helps surface joins like SHIPMENT_GID (indexed) -> SHIPMENT (PK) even when
        # the source table does not explicitly declare the FK.
        for indexed_col in indexed_cols:
            # DOMAIN_NAME is a filter column in OTM and should not be used to infer joins.
            if indexed_col.upper() == "DOMAIN_NAME":
                continue

            for pk_table in pk_index.get(indexed_col, []):
                if pk_table == table_name:
                    continue
                edge_key = (table_name, pk_table, f"idx_pk_{indexed_col}")
                if edge_key in seen_edges:
                    continue
                seen_edges.add(edge_key)

                # Weight: prefer this join over multi-hop indirect joins.
                # Give it a slightly better weight than two minimal edges (0.3+0.3=0.6).
                weight = 0.55
                if col_not_null.get(indexed_col, False):
                    weight = 0.45

                edges.append({
                    "from_table": table_name,
                    "to_table": pk_table,
                    "join_columns": [(indexed_col, indexed_col)],
                    "fk_name": "",
                    "type": "indexed_pk",
                    "weight": round(weight, 3),
                })

                rev_key = (pk_table, table_name, f"idx_pk_{indexed_col}_rev")
                if rev_key not in seen_edges:
                    seen_edges.add(rev_key)
                    edges.append({
                        "from_table": pk_table,
                        "to_table": table_name,
                        "join_columns": [(indexed_col, indexed_col)],
                        "fk_name": "",
                        "type": "indexed_pk_rev",
                        "weight": round(weight + 0.2, 3),
                    })

    graph = {
        "tables": tables,
        "edges": edges,
        "stats": {
            "table_count": len(tables),
            "edge_count": len(edges),
        },
    }

    # ── Persist cache ────────────────────────────────────────────────────────
    try:
        GRAPH_CACHE.parent.mkdir(parents=True, exist_ok=True)
        with open(GRAPH_CACHE, "w", encoding="utf-8") as fh:
            json.dump(graph, fh)
        logger.info(
            "Graph cached → %s  (%d tables, %d edges)",
            GRAPH_CACHE, len(tables), len(edges),
        )
    except Exception as exc:
        logger.error("Could not save graph cache: %s", exc)

    return graph


def load_graph() -> Dict:
    """Load from cache if available, otherwise build from scratch."""
    if GRAPH_CACHE.exists():
        try:
            with open(GRAPH_CACHE, "r", encoding="utf-8") as fh:
                graph = json.load(fh)
            logger.info("Graph loaded from cache: %s", graph.get("stats"))
            return graph
        except Exception as exc:
            logger.warning("Cache corrupt, rebuilding: %s", exc)
    return build_graph()
