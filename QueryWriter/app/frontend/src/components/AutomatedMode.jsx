/**
 * AutomatedMode.jsx
 * Auto-generates and ranks the top-10 join paths between two tables.
 * The user picks a path, selects columns, and generates SQL.
 */
import React, { useState, useEffect } from 'react'
import {
  Box, Stack, Typography, Autocomplete, TextField,
  Button, Card, CardActionArea, CardContent,
  Chip, Divider, Alert, CircularProgress, Grid,
  LinearProgress, Tooltip,
} from '@mui/material'
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline'
import CloseIcon from '@mui/icons-material/Close'
import ColumnSelector from './ColumnSelector'
import { api } from '../api'

const STEPS = {
  SELECT_TABLES: 0,
  PICK_BASE_PATH: 1,
  EXTEND_PATH: 2,
  SELECT_COLUMNS: 3,
}

export default function AutomatedMode({ onQueryReady }) {
  const [schemas, setSchemas]             = useState([])
  const [schema, setSchema]               = useState('')
  const [tables, setTables]               = useState([])
  const [selectedTables, setSelectedTables] = useState([])
  const [step, setStep]                   = useState(STEPS.SELECT_TABLES)

  // Path search results (base table pair)
  const [paths, setPaths]                 = useState([])   // [{tables, joins, weight}]
  const [selectedPathIdx, setSelectedPathIdx] = useState(null)
  const [searching, setSearching]         = useState(false)

  // Current join path (built incrementally)
  const [joinPath, setJoinPath]           = useState([])
  const [joinedTables, setJoinedTables]   = useState([])
  const [remainingTables, setRemainingTables] = useState([])

  // Extend path (add more tables)
  const [newTable, setNewTable]           = useState(null)
  const [anchorTable, setAnchorTable]     = useState(null)
  const [extensionPaths, setExtensionPaths] = useState([])
  const [selectedExtensionIdx, setSelectedExtensionIdx] = useState(null)
  const [extensionSearching, setExtensionSearching] = useState(false)

  // Column selection & query
  const [selectedColumns, setSelectedColumns] = useState({})
  const [generating, setGenerating]       = useState(false)
  const [error, setError]                 = useState('')

  // ── Load schemas on mount ──────────────────────────────────────────────────
  useEffect(() => {
    api.getSchemas()
      .then(r => {
        setSchemas(r.schemas || [])
        if (r.schemas?.length === 1) setSchema(r.schemas[0])
      })
      .catch(console.error)
  }, [])

  // ── Load tables when schema changes ───────────────────────────────────────
  useEffect(() => {
    if (!schema) return
    api.getTables(schema)
      .then(r => setTables(r.tables || []))
      .catch(console.error)
  }, [schema])

  // ── Helpers ─────────────────────────────────────────────────────────────
  function getTablesFromJoinPath(path) {
    const tables = []
    const seen = new Set()
    if (!path || path.length === 0) return tables
    const first = (path[0].from_table || '').toUpperCase()
    tables.push(first)
    seen.add(first)
    for (const step of path) {
      const t = (step.to_table || '').toUpperCase()
      if (!seen.has(t)) {
        tables.push(t)
        seen.add(t)
      }
    }
    return tables
  }

  function appendJoinPath(basePath, extensionPath) {
    const existing = new Set(getTablesFromJoinPath(basePath))
    const result = [...basePath]
    for (const step of extensionPath) {
      const toT = (step.to_table || '').toUpperCase()
      if (!existing.has(toT)) {
        result.push(step)
        existing.add(toT)
      }
    }
    return result
  }

  function filterExtensionPaths(paths, baseTables, anchor) {
    const baseSet = new Set((baseTables || []).map(t => String(t).toUpperCase()))
    return (Array.isArray(paths) ? paths : []).filter(p => {
      const tables = Array.isArray(p?.tables) ? p.tables.map(t => String(t).toUpperCase()) : []
      if (tables.length === 0) return false
      // Path must start from the selected anchor
      if (tables[0] !== (anchor || '').toUpperCase()) return false
      // Only allow paths that don't traverse already-included tables (except anchor)
      for (let i = 1; i < tables.length; i += 1) {
        if (baseSet.has(tables[i])) return false
      }
      return true
    })
  }

  // ── Find base paths (first two tables) ─────────────────────────────────────
  async function handleFindPaths() {
    if (!selectedTables || selectedTables.length < 2) return
    setError('')
    setSearching(true)
    setPaths([])
    setSelectedPathIdx(null)
    try {
      const start = selectedTables[0].toUpperCase()
      const end = selectedTables[1].toUpperCase()
      const r = await api.findPaths(start, end, 10)
      if (!r.paths || r.paths.length === 0) {
        setError(`No join path found between ${start} and ${end}.`)
        return
      }
      // Deduplicate paths by their table sequence + join columns.
      const seen = new Set()
      const unique = []
      ;(Array.isArray(r.paths) ? r.paths : []).forEach(p => {
        const tables = Array.isArray(p?.tables) ? p.tables : []
        const joins = Array.isArray(p?.joins) ? p.joins : []
        const key = `${tables.join('|')}:${joins
          .map(j => {
            const cols = Array.isArray(j?.join_columns) ? j.join_columns : []
            return cols
              .map(c => (Array.isArray(c) ? c.join(':') : String(c)))
              .join(',')
          })
          .join(';')}`
        if (!seen.has(key)) {
          seen.add(key)
          unique.push(p)
        }
      })
      setPaths(unique)
      setStep(STEPS.PICK_BASE_PATH)
    } catch (e) {
      setError('Path search failed: ' + (e.message || ''))
    } finally {
      setSearching(false)
    }
  }

  // ── User selects the initial base path ───────────────────────────────────
  function handleSelectBasePath(idx) {
    setSelectedPathIdx(idx)
    setSelectedColumns({})

    const chosen = paths[idx]
    const path = chosen?.joins || []
    const tablesInPath = getTablesFromJoinPath(path)

    setJoinPath(path)
    setJoinedTables(tablesInPath)

    // Allow adding *any* table not already in the chosen join path.
    const remaining = tables
      .map(t => t.toUpperCase())
      .filter(t => !tablesInPath.includes(t))

    setRemainingTables(remaining)
    setStep(remaining.length ? STEPS.EXTEND_PATH : STEPS.SELECT_COLUMNS)
  }

  // ── Generate SQL ───────────────────────────────────────────────────────────
  async function handleGenerateQuery() {
    if (!joinPath || joinPath.length === 0) return
    setGenerating(true)
    setError('')
    try {
      const r = await api.generateQuery(joinPath, selectedColumns, schema)
      onQueryReady(r.query)
    } catch (e) {
      setError('Failed to generate query: ' + (e.message || ''))
    } finally {
      setGenerating(false)
    }
  }

  // ── Reset ──────────────────────────────────────────────────────────────────
  function handleReset() {
    setStep(STEPS.SELECT_TABLES)
    setSelectedTables([])
    setPaths([])
    setSelectedPathIdx(null)
    setJoinPath([])
    setJoinedTables([])
    setRemainingTables([])
    setNewTable(null)
    setAnchorTable(null)
    setExtensionPaths([])
    setSelectedExtensionIdx(null)
    setSelectedColumns({})
    setError('')
  }

  // ── Extension (add more tables) ─────────────────────────────────────────────
  async function handleFindExtensionPaths() {
    if (!anchorTable || !newTable) return
    setError('')
    setExtensionSearching(true)
    setExtensionPaths([])
    setSelectedExtensionIdx(null)
    try {
      const r = await api.findPaths(anchorTable.toUpperCase(), newTable.toUpperCase(), 10)
      const filtered = filterExtensionPaths(r.paths || [], joinedTables, anchorTable)
      if (!filtered.length) {
        setError(`No join path found from ${anchorTable} to ${newTable} that avoids existing tables.`)
        return
      }
      // Deduplicate extension paths (by tables + join columns)
      const seenExt = new Set()
      const uniqueExt = []
      filtered.forEach(p => {
        const key = `${(p.tables || []).join('|')}:${(p.joins || []).map(j => (j.join_columns || []).map(c => c.join(':')).join(',')).join(';')}`
        if (!seenExt.has(key)) {
          seenExt.add(key)
          uniqueExt.push(p)
        }
      })
      setExtensionPaths(uniqueExt)
      setSelectedExtensionIdx(0)
    } catch (e) {
      setError('Extension search failed: ' + (e.message || ''))
    } finally {
      setExtensionSearching(false)
    }
  }

  function handleSelectExtensionPath(idx) {
    setSelectedExtensionIdx(idx)
  }

  function truncateJoinPathAfter(table) {
    const idx = joinedTables.findIndex(t => t === table)
    if (idx <= 0) return

    const newTables = joinedTables.slice(0, idx + 1)
    const newPath = joinPath.filter(step => newTables.includes(step.from_table) && newTables.includes(step.to_table))

    const nextRemaining = tables
      .map(t => t.toUpperCase())
      .filter(t => !newTables.includes(t))

    setJoinPath(newPath)
    setJoinedTables(newTables)
    setRemainingTables(nextRemaining)
    setStep(STEPS.EXTEND_PATH)
  }

  function handleApplyExtension() {
    if (selectedExtensionIdx === null) return
    const chosen = extensionPaths[selectedExtensionIdx]
    if (!chosen) return

    const combined = appendJoinPath(joinPath, chosen.joins || [])
    const tablesInPath = getTablesFromJoinPath(combined)

    const nextRemaining = tables
      .map(t => t.toUpperCase())
      .filter(t => !tablesInPath.includes(t))

    setJoinPath(combined)
    setJoinedTables(tablesInPath)
    setRemainingTables(nextRemaining)

    // Reset extension UI state
    setNewTable(null)
    setAnchorTable(null)
    setExtensionPaths([])
    setSelectedExtensionIdx(null)

    if (nextRemaining.length > 0) {
      setStep(STEPS.EXTEND_PATH)
    } else {
      setStep(STEPS.SELECT_COLUMNS)
    }
  }

  function handleFinishBuilding() {
    setStep(STEPS.SELECT_COLUMNS)
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  const bestWeight = (() => {
    const weights = []
    if (paths.length > 0) weights.push(...paths.map(p => p.weight || 0))
    if (extensionPaths.length > 0) weights.push(...extensionPaths.map(p => p.weight || 0))
    return weights.length > 0 ? Math.min(...weights) : 1
  })()

  function weightColor(w) {
    // green for best, orange for middle, red for worst
    const ratio = (w - bestWeight) / (bestWeight + 0.1)
    if (ratio < 0.5) return 'success'
    if (ratio < 1.5) return 'warning'
    return 'error'
  }

  const chosenPath = selectedPathIdx !== null ? paths[selectedPathIdx] : null
  const uniquePathTables = getTablesFromJoinPath(joinPath)

  return (
    <Box sx={{ p: 2 }}>
      {/* Header */}
      <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 2 }}>
        <AutoFixHighIcon color="primary" />
        <Typography variant="h6">Lazy Query Writer</Typography>
        {step !== STEPS.SELECT_TABLES && (
          <Button size="small" onClick={handleReset} sx={{ ml: 'auto' }}>
            ← New search
          </Button>
        )}
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      {/* ── STEP 0: select tables to join ──────────────────────────────────── */}
      {step === STEPS.SELECT_TABLES && (
        <Card variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 2 }}>
            1. Choose at least two tables
          </Typography>
          <Stack spacing={2}>
            {schemas.length > 1 && (
              <Autocomplete
                options={schemas}
                value={schema}
                onChange={(_, v) => setSchema(v || '')}
                renderInput={p => <TextField {...p} label="Schema" size="small" />}
              />
            )}
            <Typography variant="body2" color="textSecondary" sx={{ mb: 1 }}>
              Start by picking two tables. After you select a path between them, you can add more tables incrementally.
            </Typography>
            <Autocomplete
              multiple
              options={tables}
              value={selectedTables}
              onChange={(_, v) => setSelectedTables(v || [])}
              renderInput={p => <TextField {...p} label="Tables (multi-select)" size="small" />}
              isOptionEqualToValue={(o, v) => o?.toLowerCase() === v?.toLowerCase()}
              filterSelectedOptions
            />
            <Button
              variant="contained" fullWidth
              disabled={selectedTables.length < 2 || searching}
              onClick={handleFindPaths}
              startIcon={searching ? <CircularProgress size={16} color="inherit" /> : <AutoFixHighIcon />}
            >
              {searching ? 'Searching…' : 'Find Best Paths for First Two Tables'}
            </Button>
          </Stack>
        </Card>
      )}

      {/* ── STEP 1: pick a base path for the first two tables ─────────────── */}
      {step === STEPS.PICK_BASE_PATH && (
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            2. Pick a join path for the first two tables ({paths.length} found — sorted best to worst)
          </Typography>

          <Grid container spacing={1.5}>
            {paths.map((p, idx) => {
              const hops = p.tables.length - 1
              return (
                <Grid item xs={12} key={idx}>
                  <Card
                    variant="outlined"
                    sx={{
                      borderColor: idx === 0 ? 'primary.main' : undefined,
                      transition: 'box-shadow 0.15s',
                      '&:hover': { boxShadow: 3 },
                    }}
                  >
                    <CardActionArea onClick={() => handleSelectBasePath(idx)}>
                      <CardContent sx={{ py: 1.5 }}>
                        <Stack direction="row" alignItems="flex-start" gap={1}>
                          {/* Rank badge */}
                          <Chip
                            label={`#${idx + 1}`}
                            size="small"
                            color={idx === 0 ? 'primary' : 'default'}
                            sx={{ minWidth: 36, fontWeight: 700 }}
                          />

                          {/* Table chain */}
                          <Box sx={{ flexGrow: 1 }}>
                            <Stack direction="column" gap={0.25}>
                              {p.tables.map((t, ti) => {
                                const joinCols = (p.joins?.[ti - 1]?.join_columns || [])
                                  .map(pair => pair.join(' = '))
                                  .filter(Boolean)
                                  .join(', ')
                                const joinText = joinCols ? `join:${joinCols}` : ''
                                return (
                                  <Stack key={ti} direction="row" alignItems="center" gap={0.5}>
                                    <Typography variant="caption" fontFamily="monospace" fontWeight={600}>
                                      {t}
                                    </Typography>
                                    {joinText && (
                                      <Typography variant="caption" color="text.secondary">
                                        ({joinText})
                                      </Typography>
                                    )}
                                    {ti < p.tables.length - 1 && (
                                      <ArrowForwardIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
                                    )}
                                  </Stack>
                                )
                              })}
                            </Stack>
                            {/* Weight bar */}
                            <Tooltip title={`Join weight: ${p.weight?.toFixed(2) ?? '—'} (lower = better)`}>
                              <LinearProgress
                                variant="determinate"
                                value={Math.min(100, (p.weight / (bestWeight * 3 + 1)) * 100)}
                                color={weightColor(p.weight)}
                                sx={{ mt: 0.75, height: 4, borderRadius: 2 }}
                              />
                            </Tooltip>
                          </Box>

                          {/* Metadata chips */}
                          <Stack direction="column" alignItems="flex-end" gap={0.5}>
                            <Chip label={`${hops} join${hops !== 1 ? 's' : ''}`} size="small" />
                            <Chip
                              label={`w=${p.weight?.toFixed(2) ?? '—'}`}
                              size="small"
                              color={weightColor(p.weight)}
                            />
                          </Stack>
                        </Stack>
                      </CardContent>
                    </CardActionArea>
                  </Card>
                </Grid>
              )
            })}
          </Grid>
        </Box>
      )}

      {/* ── STEP 2: extend the join with additional tables ─────────────────── */}
      {step === STEPS.EXTEND_PATH && (
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            3. Add more tables to the join (optional)
          </Typography>

          <Card variant="outlined" sx={{ p: 1.5, mb: 2, borderColor: 'primary.main' }}>
            <Stack direction="row" alignItems="center" gap={1}>
              <CheckCircleOutlineIcon color="primary" fontSize="small" />
              <Typography variant="caption" color="primary" fontWeight={600}>
                Current join path
              </Typography>
            </Stack>
            <Stack direction="row" flexWrap="wrap" alignItems="center" gap={0.5} sx={{ mt: 0.5 }}>
              {joinedTables.map((t, i) => (
                <React.Fragment key={i}>
                  <Chip label={t} size="small" color="primary" />
                  {i < joinedTables.length - 1 && (
                    <ArrowForwardIcon fontSize="small" color="disabled" />
                  )}
                </React.Fragment>
              ))}
            </Stack>
          </Card>

          <Stack spacing={2}>
            <Autocomplete
              options={remainingTables}
              value={newTable}
              onChange={(_, v) => setNewTable(v)}
              renderInput={p => <TextField {...p} label="Add table" size="small" />}
              isOptionEqualToValue={(o, v) => o?.toLowerCase() === v?.toLowerCase()}
            />
            <Autocomplete
              options={joinedTables}
              value={anchorTable}
              onChange={(_, v) => setAnchorTable(v)}
              renderInput={p => <TextField {...p} label="Join from table" size="small" />}
              isOptionEqualToValue={(o, v) => o?.toLowerCase() === v?.toLowerCase()}
            />
            <Button
              variant="contained" fullWidth
              disabled={!newTable || !anchorTable || extensionSearching}
              onClick={handleFindExtensionPaths}
              startIcon={extensionSearching ? <CircularProgress size={16} color="inherit" /> : <AutoFixHighIcon />}
            >
              {extensionSearching ? 'Searching…' : 'Find connection'}
            </Button>
          </Stack>

          {extensionPaths.length > 0 && (
            <Box sx={{ mt: 3 }}>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                Pick a connection path from {anchorTable} to {newTable}
              </Typography>
              <Grid container spacing={1.5}>
                {extensionPaths.map((p, idx) => {
                  const hops = p.tables.length - 1
                  return (
                    <Grid item xs={12} key={idx}>
                      <Card
                        variant="outlined"
                        sx={{
                          borderColor: idx === selectedExtensionIdx ? 'primary.main' : undefined,
                          transition: 'box-shadow 0.15s',
                          '&:hover': { boxShadow: 3 },
                        }}
                      >
                        <CardActionArea onClick={() => handleSelectExtensionPath(idx)}>
                          <CardContent sx={{ py: 1.5 }}>
                            <Stack direction="row" alignItems="flex-start" gap={1}>
                              <Chip
                                label={`#${idx + 1}`}
                                size="small"
                                color={idx === 0 ? 'primary' : 'default'}
                                sx={{ minWidth: 36, fontWeight: 700 }}
                              />

                              <Box sx={{ flexGrow: 1 }}>
                                <Stack direction="row" flexWrap="wrap" alignItems="center" gap={0.5}>
                                  {p.tables.map((t, ti) => (
                                    <React.Fragment key={ti}>
                                      <Typography variant="caption" fontFamily="monospace" fontWeight={600}>
                                        {t}
                                      </Typography>
                                      {ti < p.tables.length - 1 && (
                                        <ArrowForwardIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
                                      )}
                                    </React.Fragment>
                                  ))}
                                </Stack>
                                <Tooltip title={`Join weight: ${p.weight?.toFixed(2) ?? '—'} (lower = better)`}>
                                  <LinearProgress
                                    variant="determinate"
                                    value={Math.min(100, (p.weight / (bestWeight * 3 + 1)) * 100)}
                                    color={weightColor(p.weight)}
                                    sx={{ mt: 0.75, height: 4, borderRadius: 2 }}
                                  />
                                </Tooltip>
                              </Box>

                              <Stack direction="column" alignItems="flex-end" gap={0.5}>
                                <Chip label={`${hops} join${hops !== 1 ? 's' : ''}`} size="small" />
                                <Chip
                                  label={`w=${p.weight?.toFixed(2) ?? '—'}`}
                                  size="small"
                                  color={weightColor(p.weight)}
                                />
                              </Stack>
                            </Stack>
                          </CardContent>
                        </CardActionArea>
                      </Card>
                    </Grid>
                  )
                })}
              </Grid>

              <Button
                variant="contained" fullWidth
                sx={{ mt: 2 }}
                disabled={selectedExtensionIdx === null}
                onClick={handleApplyExtension}
              >
                Add to join path
              </Button>
            </Box>
          )}

          <Button
            variant="text"
            fullWidth
            sx={{ mt: 2 }}
            onClick={handleFinishBuilding}
          >
            Done adding tables (generate SQL)
          </Button>
        </Box>
      )}

      {/* ── STEP 3: column selection ──────────────────────────────────────── */}
      {step === STEPS.SELECT_COLUMNS && joinPath.length > 0 && (
        <Box>
          {/* Chosen path summary */}
          <Card variant="outlined" sx={{ p: 1.5, mb: 2, borderColor: 'primary.main' }}>
            <Stack direction="row" alignItems="center" gap={1}>
              <CheckCircleOutlineIcon color="primary" fontSize="small" />
              <Typography variant="caption" color="primary" fontWeight={600}>
                Selected path
              </Typography>
              <Button size="small" sx={{ ml: 'auto' }} onClick={() => setStep(STEPS.PICK_BASE_PATH)}>
                Change path
              </Button>
            </Stack>
            <Stack direction="row" flexWrap="wrap" alignItems="center" gap={0.5} sx={{ mt: 0.5 }}>
              {joinedTables.map((t, i) => (
                <React.Fragment key={i}>
                  <Chip
                    label={t}
                    size="small"
                    color="primary"
                    onDelete={i > 0 ? () => truncateJoinPathAfter(t) : undefined}
                    deleteIcon={i > 0 ? <CloseIcon fontSize="small" /> : null}
                    sx={{ cursor: i > 0 ? 'pointer' : 'default' }}
                  />
                  {i < joinedTables.length - 1 && (
                    <ArrowForwardIcon fontSize="small" color="disabled" />
                  )}
                </React.Fragment>
              ))}
            </Stack>
          </Card>

          <Typography variant="subtitle2" fontWeight={600} sx={{ mb: 1 }}>
            3. Select columns (optional — leave empty to include all)
          </Typography>

          <ColumnSelector
            tables={uniquePathTables}
            selectedColumns={selectedColumns}
            onChange={setSelectedColumns}
          />

          <Divider sx={{ my: 2 }} />

          <Button
            variant="contained" size="large" fullWidth
            onClick={handleGenerateQuery}
            disabled={generating}
          >
            {generating ? <CircularProgress size={22} /> : 'Generate SQL'}
          </Button>
        </Box>
      )}
    </Box>
  )
}
