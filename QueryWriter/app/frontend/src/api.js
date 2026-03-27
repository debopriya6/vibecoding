/**
 * api.js  –  thin wrapper around the backend REST API
 */
import axios from 'axios'

const http = axios.create({ baseURL: '/api' })

export const api = {

  /* ── Metadata ─────────────────────────────────────────────────────────── */
  getSchemas: () =>
    http.get('/schemas').then(r => r.data),

  getTables: (schema) =>
    http.get('/tables', { params: schema ? { schema } : {} }).then(r => r.data),

  getTableColumns: (tableName) =>
    http.get(`/table/${tableName}/columns`).then(r => r.data),

  getBatchColumns: (tables) =>
    http.post('/tables/columns', { tables }).then(r => r.data),

  /* ── Path finding ─────────────────────────────────────────────────────── */
  findPaths: (startTable, endTable, maxPaths = 10) =>
    http.post('/find-paths', {
      start_table: startTable,
      end_table: endTable,
      max_paths: maxPaths,
    }).then(r => r.data),

  findPathsForTables: (tables, maxPaths = 10) => {
    const safeTables = (Array.isArray(tables) ? tables : []).map(t => String(t))
    return http.post('/find-paths-for-tables', {
      tables: safeTables,
      max_paths: maxPaths,
    }).then(r => r.data)
  },

  /* ── Assisted mode ────────────────────────────────────────────────────── */
  getNextTables: (currentPath, endTable) =>
    http.post('/assisted/next-tables', {
      current_path: currentPath,
      end_table: endTable,
    }).then(r => r.data),

  buildJoinPath: (tables) =>
    http.post('/assisted/build-join-path', { tables }).then(r => r.data),

  /* ── Query generation ─────────────────────────────────────────────────── */
  generateQuery: (joinPath, selectedColumns, schema = 'glogowner') => {
    const safePath = Array.isArray(joinPath) ? joinPath : []
    const safeColumns = typeof selectedColumns === 'object' && selectedColumns !== null
      ? selectedColumns
      : {}
    return http.post('/generate-query', {
      join_path: safePath,
      selected_columns: safeColumns,
      schema,
    }).then(r => r.data)
  },

  /* ── Admin ────────────────────────────────────────────────────────────── */
  rebuildGraph: () =>
    http.post('/rebuild-graph').then(r => r.data),

  health: () =>
    http.get('/health').then(r => r.data),

  /* ── OTM Config ─────────────────────────────────────────────────────── */
  getConfig: () =>
    http.get('/config/get').then(r => r.data),

  setConfig: (host, username, password, domain) =>
    http.post('/config/set', { host, username, password, domain }).then(r => r.data),

  testConnection: () =>
    http.post('/config/test-connection').then(r => r.data),

  syncTables: () =>
    http.post('/config/sync-tables').then(r => r.data),

  getSyncStatus: () =>
    http.get('/config/sync-status').then(r => r.data),

  clearTableFilter: () =>
    http.post('/config/clear-table-filter').then(r => r.data),

  saveTableFilter: (name) =>
    http.post('/config/save-table-filter', { name }).then(r => r.data),

  loadTableFilter: (name) =>
    http.post('/config/load-table-filter', { name }).then(r => r.data),

  listTableFilters: () =>
    http.get('/config/list-table-filters').then(r => r.data),

  deleteTableFilter: (name) =>
    http.post('/config/delete-table-filter', { name }).then(r => r.data),

  /* ── Run query on OTM ─────────────────────────────────────────────────── */
  testQuery: (query) =>
    http.post('/test-query', { query: String(query) }).then(r => r.data),
}
