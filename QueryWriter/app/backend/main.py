"""
main.py  –  OTM Query Writer  FastAPI backend
"""

import asyncio
import base64
import logging
import xml.etree.ElementTree as ET
from collections import deque
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional, Set

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from graph_builder import build_graph, load_graph
from query_generator import generate_oracle_query

import json
import os

logging.basicConfig(level=logging.INFO, format="%(levelname)s  %(name)s  %(message)s")
logger = logging.getLogger(__name__)

# ── Module-level graph data (loaded once at startup) ─────────────────────────
_graph: Optional[Dict] = None
_adj: Optional[Dict[str, List[str]]] = None        # table → [neighbour, ...]
_edge_map: Optional[Dict] = None                   # (from, to) → [edge, ...]
# ── OTM connection config (stored in memory, persists for server lifetime) ────────
_otm_config: Dict[str, str] = {
    "host": "",       # e.g.  https://otmgtm-test-feesers.otmgtm.us-ashburn-1.ocs.oraclecloud.com
    "username": "",
    "password": "",
    "domain": "",
}
# When non-None, only these tables are offered in the UI (synced from OTM)
_otm_tables: Optional[Set[str]] = None

# Persistence for saved table filter
SAVED_FILTER_DIR = "./data/otm_filters"
DEFAULT_FILTER_NAME = "default"

# Progress state for the background sync job
_sync_state: Dict = {"status": "idle", "progress": 0, "total": 0, "table_count": 0, "error": ""}

DBXML_PATH = "GC3/glog.integration.servlet.DBXMLServlet"

def _require_graph() -> Dict:
    if _graph is None:
        raise HTTPException(status_code=503, detail="Graph not loaded yet")
    return _graph


def _is_table_allowed(table: str) -> bool:
    """Return true if the table is allowed by the current OTM table filter."""
    if _otm_tables is None:
        return True
    return table.upper() in _otm_tables


def _filter_path(name: str) -> str:
    safe = os.path.basename(name).replace('..', '')
    return os.path.join(SAVED_FILTER_DIR, f"{safe}.json")


def _load_saved_filter(name: str = DEFAULT_FILTER_NAME):
    global _otm_tables
    try:
        path = _filter_path(name)
        if os.path.exists(path):
            with open(path, 'r', encoding='utf-8') as f:
                data = json.load(f)
            if isinstance(data, list):
                _otm_tables = set(t.upper() for t in data)
    except Exception:
        # ignore errors; do not block startup
        pass


def _save_filter_to_disk(name: str = DEFAULT_FILTER_NAME):
    if _otm_tables is None:
        return
    try:
        os.makedirs(SAVED_FILTER_DIR, exist_ok=True)
        with open(_filter_path(name), 'w', encoding='utf-8') as f:
            json.dump(sorted(_otm_tables), f, indent=2)
    except Exception:
        pass


def _list_saved_filters() -> List[str]:
    try:
        if not os.path.exists(SAVED_FILTER_DIR):
            return []
        return [os.path.splitext(f)[0] for f in os.listdir(SAVED_FILTER_DIR) if f.endswith('.json')]
    except Exception:
        return []


def _delete_saved_filter(name: str):
    try:
        path = _filter_path(name)
        if os.path.exists(path):
            os.remove(path)
    except Exception:
        pass



def _build_lookup(graph: Dict):
    """Build adjacency list and edge-map from raw graph."""
    adj: Dict[str, List[str]] = {}
    edge_map: Dict = {}
    for edge in graph["edges"]:
        ft, tt = edge["from_table"], edge["to_table"]
        adj.setdefault(ft, []).append(tt)
        key = (ft, tt)
        edge_map.setdefault(key, []).append(edge)
    return adj, edge_map


# ── App lifecycle ────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    global _graph, _adj, _edge_map
    logger.info("Loading graph …")
    _graph = load_graph()
    _adj, _edge_map = _build_lookup(_graph)
    logger.info("Graph ready: %s", _graph["stats"])

    # Load any previously saved table filter (default name)
    _load_saved_filter()
    if _otm_tables is not None:
        logger.info("Loaded saved table filter (%d tables)", len(_otm_tables))

    yield
    logger.info("Shutdown")


app = FastAPI(
    title="OTM Query Writer API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Health ───────────────────────────────────────────────────────────────────

@app.get("/api/health")
async def health():
    graph = _require_graph()
    return {"status": "ok", "stats": graph["stats"]}


# ── Graph management ─────────────────────────────────────────────────────────

@app.post("/api/rebuild-graph")
async def rebuild_graph_endpoint():
    global _graph, _adj, _edge_map
    _graph = build_graph()
    _adj, _edge_map = _build_lookup(_graph)
    return {"status": "rebuilt", "stats": _graph["stats"]}


# ── Schema / Table endpoints ─────────────────────────────────────────────────

@app.get("/api/schemas")
async def get_schemas():
    graph = _require_graph()
    schemas = sorted({t["schema"] for t in graph["tables"].values()})
    return {"schemas": schemas}


@app.get("/api/tables")
async def get_tables(schema: Optional[str] = None):
    graph = _require_graph()
    tables = graph["tables"]
    if schema:
        tables = {k: v for k, v in tables.items() if v["schema"] == schema}
    # Apply OTM-synced filter if active
    if _otm_tables is not None:
        tables = {k: v for k, v in tables.items() if k.upper() in _otm_tables}
    return {"tables": sorted(tables.keys())}


@app.get("/api/table/{table_name}/columns")
async def get_table_columns(table_name: str):
    graph = _require_graph()
    t = table_name.upper()
    if t not in graph["tables"]:
        raise HTTPException(404, f"Table not found: {t}")
    td = graph["tables"][t]
    return {
        "table": t,
        "schema": td["schema"],
        "columns": td["columns"],
        "primary_keys": td["primary_keys"],
    }


class BatchColumnsRequest(BaseModel):
    tables: List[str]


@app.post("/api/tables/columns")
async def get_batch_columns(req: BatchColumnsRequest):
    graph = _require_graph()
    result = {}
    for name in req.tables:
        t = name.upper()
        if t in graph["tables"]:
            td = graph["tables"][t]
            result[t] = {
                "columns": td["columns"],
                "primary_keys": td["primary_keys"],
                "schema": td["schema"],
            }
    return {"tables": result}


# ── Path Finding ─────────────────────────────────────────────────────────────

class PathRequest(BaseModel):
    start_table: str
    end_table: str
    max_paths: int = 10
    max_depth: int = 8


def _find_paths(
    adj: Dict, edge_map: Dict, tables: Dict,
    start: str, end: str,
    max_paths: int = 10, max_depth: int = 8,
) -> List[Dict]:
    """
    BFS path search.  Returns up to *max_paths* paths sorted by total edge weight
    (lower = shorter / stronger joins).

    This respects the current OTM table filter (if enabled) by ignoring nodes
    not present in _otm_tables.
    """
    if start not in tables or end not in tables:
        return []

    def allowed(t: str) -> bool:
        return _otm_tables is None or t.upper() in _otm_tables

    if not allowed(start) or not allowed(end):
        return []
    if start == end:
        return [{"tables": [start], "joins": [], "weight": 0.0}]

    results: List[Dict] = []
    # queue entry: (current, path_list, joins_list, total_weight)
    queue: deque = deque([(start, [start], [], 0.0)])

    # We search for up to max_paths*4 raw results then take the best
    search_limit = max_paths * 4

    while queue and len(results) < search_limit:
        current, path, joins, weight = queue.popleft()

        if current == end:
            results.append({"tables": path, "joins": joins, "weight": round(weight, 3)})
            continue

        if len(path) > max_depth:
            continue

        for neighbour in adj.get(current, []):
            if neighbour in path:
                continue
            if not allowed(neighbour):
                continue
            key = (current, neighbour)
            if key not in edge_map:
                continue
            # Pick the cheapest edge between these two tables
            best = min(edge_map[key], key=lambda e: e.get("weight", 1.0))
            ew = best.get("weight", 1.0)
            queue.append((
                neighbour,
                path + [neighbour],
                joins + [{
                    "from_table": current,
                    "to_table": neighbour,
                    "join_columns": best["join_columns"],
                    "fk_name": best.get("fk_name", ""),
                    "type": best.get("type", ""),
                }],
                weight + ew,
            ))

    results.sort(key=lambda x: (x["weight"], len(x["tables"])))
    return results[:max_paths]


@app.post("/api/find-paths")
async def find_paths(req: PathRequest):
    graph = _require_graph()
    start = req.start_table.upper()
    end = req.end_table.upper()
    paths = _find_paths(
        _adj, _edge_map, graph["tables"],
        start, end,
        max_paths=req.max_paths,
        max_depth=req.max_depth,
    )
    return {"paths": paths, "count": len(paths), "start": start, "end": end}


class PathFromTablesRequest(BaseModel):
    tables: List[str]
    max_paths: int = 10
    max_depth: int = 8


@app.post("/api/find-paths-for-tables")
async def find_paths_for_tables(req: PathFromTablesRequest):
    """Find join paths that include all requested tables (order is used for start/end).

    The request is a list of table names (case-insensitive). The first/last tables
    are used as start/end for basic path searching, and results are filtered to
    ensure all requested tables are present.
    """
    graph = _require_graph()
    tables = [t.upper() for t in req.tables if t]
    if len(tables) < 2:
        return {"paths": [], "count": 0, "tables": tables}

    # Limit brute-force search for too many tables
    if len(tables) > 6:
        raise HTTPException(400, detail="Too many tables; please select 6 or fewer.")

    required = set(tables)
    candidates: List[Dict] = []

    # Search using requested order as start/end, plus fallback permutations
    # to improve chance of finding a complete path.
    combos = [(tables[0], tables[-1])]
    if len(tables) > 2:
        # Add a few extra permutations (first/second, second/last) to help find paths.
        combos.append((tables[0], tables[1]))
        combos.append((tables[-2], tables[-1]))

    seen_paths = set()
    for start, end in combos:
        paths = _find_paths(
            _adj, _edge_map, graph["tables"],
            start, end,
            max_paths=req.max_paths * 3,
            max_depth=req.max_depth,
        )
        for p in paths:
            pt = tuple(p["tables"])
            if pt in seen_paths:
                continue
            seen_paths.add(pt)
            if required.issubset(set(p["tables"])):
                candidates.append(p)

    candidates.sort(key=lambda x: (x["weight"], len(x["tables"])))
    candidates = candidates[: req.max_paths]

    return {"paths": candidates, "count": len(candidates), "tables": tables}


# ── Assisted Mode ────────────────────────────────────────────────────────────

class AssistedNextRequest(BaseModel):
    current_path: List[str]
    end_table: str
    max_depth: int = 7


def _can_reach(adj: Dict, start: str, goal: str, max_depth: int = 7) -> bool:
    """Lightweight BFS reachability check."""
    if start == goal:
        return True
    visited = {start}
    queue: deque = deque([(start, 0)])
    while queue:
        node, depth = queue.popleft()
        if depth >= max_depth:
            continue
        for nb in adj.get(node, []):
            if nb == goal:
                return True
            if nb not in visited:
                visited.add(nb)
                queue.append((nb, depth + 1))
    return False


def _is_pk_join(from_table: str, join_cols: list) -> bool:
    """Return True if the join is primarily based on the from_table's primary key(s).

    This is used to prioritize joins that are likely to be stable (key-based)
    and avoid joins that rely on optional or non-key columns.

    This check ignores DOMAIN_NAME columns since those are typically used for
    filtering rather than true relationships between tables.
    """

    if from_table not in _graph["tables"]:
        return False
    meta = _graph["tables"][from_table]
    pks = set(meta.get("primary_keys", []))
    col_not_null = meta.get("col_not_null", {})

    # Filter out DOMAIN_NAME join columns; it should not be treated as part
    # of the join key.
    filtered = []
    for pair in join_cols or []:
        if not isinstance(pair, (list, tuple)) or len(pair) < 1:
            continue
        from_col = str(pair[0]).upper()
        if from_col == "DOMAIN_NAME":
            continue
        filtered.append(from_col)

    if not filtered:
        return False

    # Only treat this as a PK join if every participating column is a PK.
    for col in filtered:
        if col not in pks:
            return False
    return True


@app.post("/api/assisted/next-tables")
async def get_next_tables(req: AssistedNextRequest):
    _require_graph()
    path = [t.upper() for t in req.current_path]
    end = req.end_table.upper()

    if not path:
        raise HTTPException(400, "current_path cannot be empty")

    last = path[-1]
    visited = set(path)
    remaining_depth = max(1, req.max_depth - len(path))

    # Deduplicate neighbours (multiple edges to same table possible)
    neighbours = list(set(n for n in _adj.get(last, []) if n not in visited))

    valid_next = []
    for cand in neighbours:
        if not _is_table_allowed(cand):
            continue
        if cand == end:
            valid_next.append({"table": cand, "is_end": True, "join_info": ""})
            continue

        # Evaluate all possible edges between last -> cand.
        # Only consider joins where the from-table join columns are based on its primary keys.
        # This filters out joins based on optional or non-key columns.
        best_edge = None
        best_edge_filtered_join_cols = []
        best_score = float('inf')

        for edge in _edge_map.get((last, cand), []):
            join_cols = edge.get("join_columns", [])
            if not join_cols:
                continue

            # Remove DOMAIN_NAME from join consideration; it is generally used for filtering,
            # not for defining key relationships.
            filtered_join_cols = []
            for jc in join_cols:
                if isinstance(jc, (list, tuple)) and len(jc) == 2:
                    if str(jc[0]).upper() == "DOMAIN_NAME":
                        continue
                filtered_join_cols.append(jc)

            if not filtered_join_cols:
                continue

            # Only allow joins that are based on primary key columns in the from-table.
            if not _is_pk_join(last, filtered_join_cols):
                continue

            # Does the target table index the join column(s)?
            target_idx = set(_graph["tables"].get(cand, {}).get("indexed_cols", []))
            is_indexed_join = False
            for jc in filtered_join_cols:
                if isinstance(jc, (list, tuple)) and len(jc) == 2:
                    if str(jc[1]).upper() in target_idx:
                        is_indexed_join = True
                        break

            score = 0 if is_indexed_join else 1

            if score < best_score:
                best_score = score
                best_edge = edge
                best_edge_filtered_join_cols = filtered_join_cols

        if not best_edge:
            continue

        # Verify there is at least one full path from cand to end using the same graph.
        # This ensures we don't present options that cannot actually reach the goal.
        if not _find_paths(_adj, _edge_map, _graph["tables"], cand, end, max_paths=1, max_depth=remaining_depth):
            continue

        # Prepare join info for UI (e.g. "SHIPMENT_GID=SHIPMENT_GID").
        # Use the filtered join columns skipping DOMAIN_NAME.
        join_cols = best_edge_filtered_join_cols if 'best_edge_filtered_join_cols' in locals() else best_edge.get("join_columns", [])
        join_desc = []
        for jc in join_cols:
            if isinstance(jc, (list, tuple)) and len(jc) == 2:
                join_desc.append(f"{jc[0]}={jc[1]}")
            else:
                join_desc.append(str(jc))

        join_info = ', '.join(join_desc)

        valid_next.append({
            "table": cand,
            "is_end": False,
            "join_info": join_info,
            "priority": best_score,
        })

    # Sort: end first, then priority (PK+index first), then alphabetically
    valid_next.sort(key=lambda x: (not x["is_end"], x.get("priority", 2), x["table"]))

    return {"current_path": path, "end_table": end, "next_tables": valid_next}


class BuildJoinPathRequest(BaseModel):
    tables: List[str]


@app.post("/api/assisted/build-join-path")
async def build_join_path(req: BuildJoinPathRequest):
    """Resolve a sequence of table names into an ordered join path."""
    _require_graph()
    selected = [t.upper() for t in req.tables]

    if len(selected) < 2:
        return {"join_path": []}

    join_path = []
    for i in range(len(selected) - 1):
        ft, tt = selected[i], selected[i + 1]
        key = (ft, tt)
        if key not in _edge_map or not _edge_map[key]:
            return {
                "join_path": [],
                "error": f"No direct join found from {ft} to {tt}",
            }
        best = min(_edge_map[key], key=lambda e: e.get("weight", 1.0))
        join_path.append({
            "from_table": ft,
            "to_table": tt,
            "join_columns": best["join_columns"],
            "fk_name": best.get("fk_name", ""),
            "type": best.get("type", ""),
        })

    return {"join_path": join_path}


# ── Query Generation ─────────────────────────────────────────────────────────

class GenerateQueryRequest(BaseModel):
    model_config = {"populate_by_name": True}

    join_path: List[Dict[str, Any]]
    selected_columns: Dict[str, List[str]]
    db_schema: str = Field("glogowner", alias="schema")


@app.post("/api/generate-query")
async def generate_query_endpoint(req: GenerateQueryRequest):
    query = generate_oracle_query(
        join_path=req.join_path,
        selected_columns=req.selected_columns,
        schema=req.db_schema,
    )
    return {"query": query}


# ─────────────────────────────────────────────────────────────────────────────
# OTM Connection Configuration
# ─────────────────────────────────────────────────────────────────────────────

class OTMConfigRequest(BaseModel):
    host: str
    username: str
    password: str
    domain: str = ""


@app.post("/api/config/set")
async def set_config(req: OTMConfigRequest):
    """Save OTM connection settings (in-memory, not persisted to disk)."""
    _otm_config["host"]     = req.host.rstrip("/")
    _otm_config["username"] = req.username
    _otm_config["password"] = req.password
    _otm_config["domain"]   = req.domain
    return {"status": "saved"}


@app.get("/api/config/get")
async def get_config():
    """Return current config (password is masked)."""
    return {
        "host":     _otm_config["host"],
        "username": _otm_config["username"],
        "password": "*" * len(_otm_config["password"]) if _otm_config["password"] else "",
        "domain":   _otm_config["domain"],
        "configured": bool(_otm_config["host"] and _otm_config["username"]),
    }


def _dbxml_url() -> str:
    host = _otm_config["host"]
    if not host:
        raise HTTPException(status_code=400, detail="OTM host not configured")
    return f"{host}/{DBXML_PATH}?command=xmlExport"


def _basic_auth_header() -> dict:
    creds = base64.b64encode(
        f"{_otm_config['username']}:{_otm_config['password']}".encode()
    ).decode()
    return {"Authorization": f"Basic {creds}"}


def _wrap_sql_xml(sql: str) -> str:
    """Wrap SQL in the OTM sql2xml envelope."""
    # Escape any XML special chars in the SQL itself
    sql_escaped = sql.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return (
        "<sql2xml>"
        "<Query>"
        "<RootName>INT_ROW</RootName>"
        f"<Statement>{sql_escaped}</Statement>"
        "</Query>"
        "</sql2xml>"
    )


@app.post("/api/config/test-connection")
async def test_connection():
    """Ping OTM with a trivial query to verify credentials and connectivity."""
    url = _dbxml_url()
    headers = {**_basic_auth_header(), "Content-Type": "text/xml"}
    payload = _wrap_sql_xml("SELECT 1 FROM DUAL")
    try:
        timeout = httpx.Timeout(10.0, connect=5.0, read=10.0)
        async with httpx.AsyncClient(timeout=timeout, verify=False) as client:
            resp = await client.post(url, content=payload.encode(), headers=headers)
        if resp.status_code == 200:
            return {"status": "ok", "http_status": resp.status_code}
        return {"status": "error", "http_status": resp.status_code, "detail": resp.text[:500]}
    except httpx.RequestError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


async def _run_sync_tables():
    """
    Background task: probe each data-dictionary table on OTM using
        SELECT 1 FROM <table> WHERE domain_name = '<domain>' AND rownum = 1
    Tables that return <INT_ROW 1="1"/> are included in _otm_tables.
    Tables without a DOMAIN_NAME column are included by default (no probe needed).
    """
    global _otm_tables, _sync_state

    graph = _graph
    if not graph:
        _sync_state = {"status": "error", "progress": 0, "total": 0,
                       "table_count": 0, "error": "Graph not loaded"}
        return

    domain = _otm_config.get("domain", "").replace("'", "''")   # escape single quotes
    if not domain:
        _sync_state = {"status": "error", "progress": 0, "total": 0,
                       "table_count": 0, "error": "Domain not configured"}
        return

    url = _dbxml_url()
    headers = {**_basic_auth_header(), "Content-Type": "text/xml"}
    tables_info = graph.get("tables", {})

    # Partition tables: those with DOMAIN_NAME (need probing) vs those without
    to_probe: List[str] = []
    always_include: Set[str] = set()
    for t_name, t_info in tables_info.items():
        col_names = [
            (c["name"] if isinstance(c, dict) else c).upper()
            for c in t_info.get("columns", [])
        ]
        if "DOMAIN_NAME" in col_names:
            to_probe.append(t_name)
        else:
            always_include.add(t_name)

    total = len(to_probe)
    _sync_state = {"status": "running", "progress": 0, "total": total,
                   "table_count": 0, "error": ""}
    logger.info("Sync: probing %d tables (domain=%s); %d included by default",
                total, domain, len(always_include))

    valid_tables: Set[str] = set(always_include)
    checked = 0
    sem = asyncio.Semaphore(20)   # 20 concurrent requests

    async def probe(table_name: str):
        nonlocal checked
        sql = (f"SELECT 1 FROM {table_name} "
               f"WHERE domain_name = '{domain}' AND rownum = 1")
        payload = _wrap_sql_xml(sql).encode()
        try:
            async with sem:
                async with httpx.AsyncClient(timeout=15, verify=False) as client:
                    resp = await client.post(url, content=payload, headers=headers)
            if resp.status_code == 200 and '<INT_ROW 1="1"' in resp.text:
                valid_tables.add(table_name)
        except Exception:
            pass   # unreachable table / SQL error → silently exclude
        finally:
            checked += 1
            _sync_state["progress"] = checked

    await asyncio.gather(*[probe(t) for t in to_probe])

    _otm_tables = valid_tables
    _sync_state = {
        "status": "done",
        "progress": total,
        "total": total,
        "table_count": len(valid_tables),
        "error": "",
    }
    logger.info("Sync complete: %d tables available for domain '%s'",
                len(valid_tables), domain)


@app.post("/api/config/sync-tables")
async def sync_tables():
    """
    Start the background table-sync job and return immediately.
    Poll GET /api/config/sync-status for progress.
    """
    global _sync_state
    if not _otm_config.get("host"):
        raise HTTPException(status_code=400, detail="OTM host not configured")
    if not _otm_config.get("domain"):
        raise HTTPException(status_code=400, detail="Domain not configured")
    if _graph is None:
        raise HTTPException(status_code=503, detail="Graph not loaded")

    # If already running, don't start a second job
    if _sync_state.get("status") == "running":
        return {"status": "already_running", **_sync_state}

    _sync_state = {"status": "starting", "progress": 0,
                   "total": 0, "table_count": 0, "error": ""}
    asyncio.create_task(_run_sync_tables())
    return {"status": "started"}


@app.get("/api/config/sync-status")
async def sync_status():
    """Poll this endpoint to track sync progress."""
    return _sync_state


@app.post("/api/config/clear-table-filter")
async def clear_table_filter():
    """Remove the OTM-synced table filter (show all tables again)."""
    global _otm_tables
    _otm_tables = None
    return {"status": "cleared"}


class FilterNameRequest(BaseModel):
    name: str = DEFAULT_FILTER_NAME


@app.post("/api/config/save-table-filter")
async def save_table_filter(req: FilterNameRequest):
    """Persist the current filtered table list to disk for future sessions."""
    if _otm_tables is None:
        raise HTTPException(status_code=400, detail="No table filter to save")
    _save_filter_to_disk(req.name)
    return {"status": "saved", "table_count": len(_otm_tables), "name": req.name}


@app.post("/api/config/load-table-filter")
async def load_table_filter(req: FilterNameRequest):
    """Load a saved table filter from disk (if available)."""
    _load_saved_filter(req.name)
    if _otm_tables is None:
        return {"status": "none", "name": req.name}
    return {"status": "loaded", "table_count": len(_otm_tables), "name": req.name}


@app.get("/api/config/list-table-filters")
async def list_table_filters():
    """List saved filter names."""
    return {"filters": _list_saved_filters()}


@app.post("/api/config/delete-table-filter")
async def delete_table_filter(req: FilterNameRequest):
    """Delete a saved filter file."""
    _delete_saved_filter(req.name)
    return {"status": "deleted", "name": req.name}


@app.post("/api/test-query")
async def test_query_on_otm(body: Dict[str, Any]):
    """
    Run a SQL string against the connected OTM instance via the DBXML servlet.
    Returns the raw XML response from OTM.

    By default, the query is wrapped to return only the first 50 rows to avoid
    long-running requests.
    """
    sql = body.get("query", "").strip()
    if not sql:
        raise HTTPException(status_code=400, detail="No query provided")
    # Strip trailing semicolon — OTM’s DBXML does not accept it
    if sql.endswith(";"):
        sql = sql[:-1].strip()

    # Limit rows by default, unless the query already contains an obvious limit.
    lower = sql.lower()
    if "rownum" not in lower and "fetch" not in lower and "limit" not in lower:
        sql = f"SELECT * FROM ({sql}) WHERE rownum <= 50"

    url = _dbxml_url()
    headers = {**_basic_auth_header(), "Content-Type": "text/xml"}
    payload = _wrap_sql_xml(sql)
    try:
        async with httpx.AsyncClient(timeout=60, verify=False) as client:
            resp = await client.post(url, content=payload.encode(), headers=headers)
        return {
            "http_status": resp.status_code,
            "xml_response": resp.text,
            "ok": resp.status_code == 200,
        }
    except httpx.RequestError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
