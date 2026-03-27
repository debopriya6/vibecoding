/**
 * AssistedMode.jsx
 * Step-by-step guided join builder: the user picks a start table, then
 * each subsequent step shows only tables that are reachable toward the end.
 */
import React, { useState, useEffect, useCallback } from 'react'
import {
  Box, Stack, Typography, Autocomplete, TextField,
  Button, Card, CardActionArea, CardContent,
  Chip, Divider, Alert, CircularProgress, Skeleton, Tooltip,
} from '@mui/material'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import RestartAltIcon from '@mui/icons-material/RestartAlt'
import SmartToyIcon from '@mui/icons-material/SmartToy'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import ColumnSelector from './ColumnSelector'
import { api } from '../api'

const STEPS = { SELECT_ENDPOINTS: 0, BUILD_PATH: 1, SELECT_COLUMNS: 2 }

export default function AssistedMode({ onQueryReady }) {
  const [schemas, setSchemas]           = useState([])
  const [schema, setSchema]             = useState('')
  const [tables, setTables]             = useState([])
  const [startTable, setStartTable]     = useState(null)
  const [endTable, setEndTable]         = useState(null)
  const [step, setStep]                 = useState(STEPS.SELECT_ENDPOINTS)

  // Path building state
  const [selectedPath, setSelectedPath] = useState([])   // ordered list of table names
  const [nextOptions, setNextOptions]   = useState([])   // { table, is_end, reachable }
  const [loadingNext, setLoadingNext]   = useState(false)
  const [pathDone, setPathDone]         = useState(false)

  // Column selection & query state
  const [joinPath, setJoinPath]         = useState([])   // from api.buildJoinPath()
  const [selectedColumns, setSelectedColumns] = useState({})
  const [generating, setGenerating]     = useState(false)
  const [error, setError]               = useState('')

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

  // ── Fetch next valid tables from backend ───────────────────────────────────
  const fetchNextOptions = useCallback(async (currentPath) => {
    if (!endTable) return
    setLoadingNext(true)
    try {
      const r = await api.getNextTables(currentPath, endTable.toUpperCase())
      setNextOptions(r.next_tables || [])
      const done = currentPath[currentPath.length - 1]?.toUpperCase() === endTable.toUpperCase()
      setPathDone(done)
    } catch (e) {
      setError('Failed to fetch next tables: ' + (e.message || ''))
    } finally {
      setLoadingNext(false)
    }
  }, [endTable])

  // ── Start path ─────────────────────────────────────────────────────────────
  function handleStart() {
    if (!startTable || !endTable) return
    setError('')
    const path = [startTable.toUpperCase()]
    setSelectedPath(path)
    setStep(STEPS.BUILD_PATH)
    fetchNextOptions(path)
  }

  // ── User clicks a next-table option ───────────────────────────────────────
  function handlePickTable(tableName) {
    const upper = tableName.toUpperCase()
    const newPath = [...selectedPath, upper]
    setSelectedPath(newPath)
    if (upper === endTable.toUpperCase()) {
      setPathDone(true)
      setNextOptions([])
    } else {
      fetchNextOptions(newPath)
    }
  }

  // ── Remove last step (undo) ────────────────────────────────────────────────
  function handleUndo() {
    if (selectedPath.length <= 1) return
    const newPath = selectedPath.slice(0, -1)
    setSelectedPath(newPath)
    setPathDone(false)
    fetchNextOptions(newPath)
  }

  // ── Build join path + move to column selection ─────────────────────────────
  async function handleBuildJoin() {
    setGenerating(true)
    setError('')
    try {
      const r = await api.buildJoinPath(selectedPath)
      setJoinPath(r.join_path || [])
      setSelectedColumns({})
      setStep(STEPS.SELECT_COLUMNS)
    } catch (e) {
      setError('Failed to resolve join path: ' + (e.message || ''))
    } finally {
      setGenerating(false)
    }
  }

  // ── Generate SQL ───────────────────────────────────────────────────────────
  async function handleGenerateQuery() {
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

  // ── Reset everything ───────────────────────────────────────────────────────
  function handleReset() {
    setStep(STEPS.SELECT_ENDPOINTS)
    setStartTable(null)
    setEndTable(null)
    setSelectedPath([])
    setNextOptions([])
    setJoinPath([])
    setSelectedColumns({})
    setPathDone(false)
    setError('')
  }

  // ── Unique tables in the join path (for ColumnSelector) ───────────────────
  const pathTables = [...new Set(selectedPath)]

  return (
    <Box sx={{ p: 2 }}>
      {/* Header */}
      <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 2 }}>
        <SmartToyIcon color="primary" />
        <Typography variant="h6">Assisted Query Builder</Typography>
        {step !== STEPS.SELECT_ENDPOINTS && (
          <Button size="small" startIcon={<RestartAltIcon />}
            onClick={handleReset} sx={{ ml: 'auto' }}>
            Restart
          </Button>
        )}
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      {/* ── STEP 0: Choose start / end ───────────────────────────────────── */}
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
              disabled={!startTable || !endTable || startTable === endTable}
              onClick={handleStart}
            >
              Start Path Selection
            </Button>
          </Stack>
        </Card>
      )}

      {/* ── STEP 1: Build path interactively ────────────────────────────── */}
      {step === STEPS.BUILD_PATH && (
        <Box>
          {/* Current path breadcrumb */}
          <Card variant="outlined" sx={{ p: 1.5, mb: 2 }}>
            <Typography variant="caption" color="text.secondary">Current path</Typography>
            <Stack direction="row" flexWrap="wrap" alignItems="center" gap={0.5} sx={{ mt: 0.5 }}>
              {selectedPath.map((tbl, i) => (
                <React.Fragment key={i}>
                  <Chip
                    label={tbl}
                    size="small"
                    color={tbl.toUpperCase() === endTable?.toUpperCase() ? 'success' : 'primary'}
                    icon={tbl.toUpperCase() === endTable?.toUpperCase() ? <CheckCircleIcon /> : undefined}
                  />
                  {i < selectedPath.length - 1 && <ArrowForwardIcon fontSize="small" color="disabled" />}
                </React.Fragment>
              ))}
            </Stack>

            {selectedPath.length > 1 && !pathDone && (
              <Button size="small" sx={{ mt: 1 }} onClick={handleUndo}>← Undo last step</Button>
            )}
          </Card>

          {/* Path complete: show generate button */}
          {pathDone ? (
            <Card variant="outlined" sx={{ p: 2, textAlign: 'center', borderColor: 'success.main' }}>
              <CheckCircleIcon color="success" sx={{ fontSize: 40, mb: 1 }} />
              <Typography variant="subtitle1" color="success.main" fontWeight={600}>
                Path complete!
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {selectedPath.join(' → ')}
              </Typography>
              <Button variant="contained" onClick={handleBuildJoin} disabled={generating}>
                {generating ? <CircularProgress size={20} /> : 'Select Columns →'}
              </Button>
            </Card>
          ) : (
            <>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                Choose next table (heading toward <strong>{endTable}</strong>):
              </Typography>

              {loadingNext ? (
                <Stack spacing={1}>
                  {[1, 2, 3].map(i => <Skeleton key={i} variant="rounded" height={56} />)}
                </Stack>
              ) : nextOptions.length === 0 ? (
                <Alert severity="warning">
                  No reachable tables found from this point. Try undoing the last step.
                </Alert>
              ) : (
                <Stack spacing={1}>
                  {nextOptions.map(opt => (
                    <Card key={opt.table} variant="outlined"
                      sx={{
                        borderColor: opt.is_end ? 'success.main' : undefined,
                        transition: 'box-shadow 0.15s',
                        '&:hover': { boxShadow: 3 },
                      }}>
                      <CardActionArea onClick={() => handlePickTable(opt.table)}>
                        <CardContent sx={{ py: 1.5 }}>
                          <Stack direction="row" alignItems="center" gap={1}>
                            <ArrowForwardIcon fontSize="small" color={opt.is_end ? 'success' : 'action'} />
                            <Box>
                              <Typography variant="body2" fontFamily="monospace" fontWeight={600}>
                                {opt.table}
                              </Typography>
                              {opt.join_info && (
                                <Typography variant="caption" color="text.secondary">
                                  (join: {opt.join_info})
                                </Typography>
                              )}
                            </Box>
                            {opt.is_end && (
                              <Chip label="END" size="small" color="success" sx={{ ml: 'auto' }} />
                            )}
                          </Stack>
                        </CardContent>
                      </CardActionArea>
                    </Card>
                  ))}
                </Stack>
              )}
            </>
          )}
        </Box>
      )}

      {/* ── STEP 2: Column selection ─────────────────────────────────────── */}
      {step === STEPS.SELECT_COLUMNS && (
        <Box>
          <Card variant="outlined" sx={{ p: 1.5, mb: 2 }}>
            <Typography variant="caption" color="text.secondary">Join path</Typography>
            <Stack direction="row" flexWrap="wrap" alignItems="center" gap={0.5} sx={{ mt: 0.5 }}>
              {selectedPath.map((tbl, i) => (
                <React.Fragment key={i}>
                  <Chip label={tbl} size="small" color="primary" />
                  {i < selectedPath.length - 1 && <ArrowForwardIcon fontSize="small" color="disabled" />}
                </React.Fragment>
              ))}
            </Stack>
          </Card>

          <Typography variant="subtitle2" fontWeight={600} sx={{ mb: 1 }}>
            2. Select columns (optional — leave empty to include all)
          </Typography>

          <ColumnSelector
            tables={pathTables}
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
