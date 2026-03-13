# QueryWriter

Oracle SQL join-path generator with a React + Material UI frontend and a Python FastAPI backend.

---

## Quick Start (Docker)

```bash
cd app
docker compose up --build
```

- Frontend → http://localhost:3000  
- Backend API → http://localhost:8000  
- Swagger docs → http://localhost:8000/docs

The data dictionary is mounted as a read-only volume from `../QueryWriter/data_dictionary`.  
The built join graph is persisted in a Docker volume (`graph-cache`) so it only needs to be built once.

---

## Local Development (no Docker)

### Backend
```bash
cd app/backend
python3 -m pip install -r requirements.txt

DATA_DICT_PATH=../../data_dictionary/json/data_dict \
GRAPH_CACHE_PATH=./data/join_graph.json \
python3 -m uvicorn main:app --reload --port 8000
```

### Frontend
```bash
cd app/frontend
npm install
npm run dev          # http://localhost:3000 (proxied to :8000)
```

---

## Architecture

```
app/
├── backend/
│   ├── graph_builder.py    # Reads JSON data dict → builds join graph
│   ├── query_generator.py  # Join path + columns → Oracle SQL
│   ├── main.py             # FastAPI app (all API endpoints)
│   └── requirements.txt
├── frontend/
│   └── src/
│       ├── App.jsx
│       ├── api.js
│       └── components/
│           ├── AssistedMode.jsx   # Step-by-step guided join builder
│           ├── AutomatedMode.jsx  # Top-10 auto-ranked path finder
│           ├── ColumnSelector.jsx # Per-table column picker
│           └── SQLPane.jsx        # SQL display with copy & highlighting
├── Dockerfile.backend
├── Dockerfile.frontend
├── nginx.conf
└── docker-compose.yml
```

---

## How It Works

1. **Graph build** — on startup the backend reads every `.json` file in `data_dict/`, building a weighted directed graph of join relationships (foreign keys → edges, lower weight = better join quality using NOT NULL + indexed columns).

2. **Path finding** — BFS over the join graph finds up to 10 shortest / best-quality paths between the chosen start and end tables.

3. **Assisted mode** — the user picks tables one at a time; only tables that are still reachable toward the end table are shown as options.

4. **SQL generation** — once a path is chosen, logical aliases (2–6 chars, initials) are assigned, columns selected via accordion checkboxes, then a formatted Oracle SELECT … JOIN … ; statement is produced.

---

## Rebuild the Graph

If the data dictionary JSON files change, click **Rebuild Graph** in the UI, or:

```bash
curl -X POST http://localhost:8000/api/rebuild-graph
```
