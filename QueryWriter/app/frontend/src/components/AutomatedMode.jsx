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
import ColumnSelector from './ColumnSelector'
import { api } from '../api'

const STEPS = { SELECT_ENDPOINTS: 0, PICK_PATH: 1, SELECT_COLUMNS: 2 }

export default function AutomatedMode({ onQueryReady }) {
  const [schemas, setSchemas]             = useState([])
  const [schema, setSchema]               = useState('')
  const [tables, setTables]               = useState([])
  const [startTable, setStartTable]       = useState(null)
  const [endTable, setEndTable]           = useState(null)
  const [step, setStep]                   = useState(STEPS.SELECT_ENDPOINTS)

  // Path search results
  const [paths, setPaths]                 = useState([])   // [{tables, joins, weight}]
  const [selectedIdx, setSelectedIdx]     = useState(null)
  const [searching, setSearching]         = useState(false)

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

  // ── Find paths ─────────────────────────────────────────────────────────────
  async function handleFindPaths() {
    if (!startTable || !endTable) return
    setError('')
    setSearching(true)
    setPaths([])
    setSelectedIdx(null)
    try {
      const r = await api.findPaths(
        startTable.toUpperCase(),
        endTable.toUpperCase(),
        10
      )
      if (!r.paths || r.paths.length === 0) {
        setError(`No join path found between ${startTable} and ${endTable}.`)
        return
      }
      setPaths(r.paths)
      setStep(STEPS.PICK_PATH)
    } catch (e) {
      setError('Path search failed: ' + (e.message || ''))
    } finally {
      setSearching(false)
    }
  }

  // ── User clicks a path card ────────────────────────────────────────────────
  function handleSelectPath(idx) {
    setSelectedIdx(idx)
    setSelectedColumns({})
    setStep(STEPS.SELECT_COLUMNS)
  }

  // ── Generate SQL ───────────────────────────────────────────────────────────
  async function handleGenerateQuery() {
    if (selectedIdx === null) return
    setGenerating(true)
    setError('')
    try {
      const chosen = paths[selectedIdx]
      const r = await api.generateQuery(chosen.joins, selectedColumns, schema)
      onQueryReady(r.query)
    } catch (e) {
      setError('Failed to generate query: ' + (e.message || ''))
    } finally {
      setGenerating(false)
    }
  }

  // ── Reset ──────────────────────────────────────────────────────────────────
  function handleReset() {
    setStep(STEPS.SELECT_ENDPOINTS)
    setStartTable(null)
    setEndTable(null)
    setPaths([])
    setSelectedIdx(null)
    setSelectedColumns({})
    setError('')
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  const bestWeight = paths.length > 0 ? paths[0].weight : 1

  function weightColor(w) {
    // green for best, orange for middle, red for worst
    const ratio = (w - bestWeight) / (bestWeight + 0.1)
    if (ratio < 0.5) return 'success'
    if (ratio < 1.5) return 'warning'
    return 'error'
  }

  const chosenPath = selectedIdx !== null ? paths[selectedIdx] : null
  const uniquePathTables = chosenPath ? [...new Set(chosenPath.tables)] : []

  return (
    <Box sx={{ p: 2 }}>
      {/* Header */}
      <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 2 }}>
        <AutoFixHighIcon color="primary" />
        <Typography variant="h6">Auto Query Generator</Typography>
        {step !== STEPS.SELECT_ENDPOINTS && (
          <Button size="small" onClick={handleReset} sx={{ ml: 'auto' }}>
            ← New search
          </Button>
        )}
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      {/* ── STEP 0: endpoint selection ───────────────────────────────────── */}
      {step === STEPS.SELECT_ENDPOINTS && (
        <Card variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 2 }}>
            1. Choose start and end tables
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
            <Autocomplete
              options={tables}
              value={startTable}
              onChange={(_, v) => setStartTable(v)}
              renderInput={p => <TextField {...p} label="Start Table" size="small" />}
              isOptionEqualToValue={(o, v) => o?.toLowerCase() === v?.toLowerCase()}
            />
            <Autocomplete
              options={tables}
              value={endTable}
              onChange={(_, v) => setEndTable(v)}
              renderInput={p => <TextField {...p} label="End Table" size="small" />}
              isOptionEqualToValue={(o, v) => o?.toLowerCase() === v?.toLowerCase()}
            />
            <Button
              variant="contained" fullWidth
              disabled={!startTable || !endTable || startTable === endTable || searching}
              onClick={handleFindPaths}
              startIcon={searching ? <CircularProgress size={16} color="inherit" /> : <AutoFixHighIcon />}
            >
              {searching ? 'Searching…' : 'Find Best Paths'}
            </Button>
          </Stack>
        </Card>
      )}

      {/* ── STEP 1: pick a path ──────────────────────────────────────────── */}
      {step === STEPS.PICK_PATH && (
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            2. Select a join path ({paths.length} found — sorted best to worst)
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
                    <CardActionArea onClick={() => handleSelectPath(idx)}>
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

      {/* ── STEP 2: column selection ──────────────────────────────────────── */}
      {step === STEPS.SELECT_COLUMNS && chosenPath && (
        <Box>
          {/* Chosen path summary */}
          <Card variant="outlined" sx={{ p: 1.5, mb: 2, borderColor: 'primary.main' }}>
            <Stack direction="row" alignItems="center" gap={1}>
              <CheckCircleOutlineIcon color="primary" fontSize="small" />
              <Typography variant="caption" color="primary" fontWeight={600}>
                Selected path
              </Typography>
              <Button size="small" sx={{ ml: 'auto' }} onClick={() => setStep(STEPS.PICK_PATH)}>
                Change path
              </Button>
            </Stack>
            <Stack direction="row" flexWrap="wrap" alignItems="center" gap={0.5} sx={{ mt: 0.5 }}>
              {chosenPath.tables.map((t, i) => (
                <React.Fragment key={i}>
                  <Chip label={t} size="small" color="primary" />
                  {i < chosenPath.tables.length - 1 && (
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
