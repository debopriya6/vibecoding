/**
 * ConfigDialog.jsx
 * OTM connection settings: host, username, password, domain.
 * Allows testing the connection and syncing the table list from OTM.
 */
import React, { useState, useEffect, useRef } from 'react'
import {
  Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Button, Stack, Typography, Alert,
  Divider, Chip, CircularProgress, IconButton, Tooltip,
  InputAdornment, Box, LinearProgress,
} from '@mui/material'
import SettingsIcon from '@mui/icons-material/Settings'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import ErrorIcon from '@mui/icons-material/Error'
import SyncIcon from '@mui/icons-material/Sync'
import ClearIcon from '@mui/icons-material/Clear'
import VisibilityIcon from '@mui/icons-material/Visibility'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import { api } from '../api'

// Persist non-sensitive config in localStorage so it survives page reload
const LS_KEY = 'otm_config'

function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}')
  } catch {
    return {}
  }
}

export default function ConfigDialog({ open, onClose }) {
  const saved = loadSaved()

  const [host, setHost]         = useState(saved.host || '')
  const [username, setUsername] = useState(saved.username || '')
  const [password, setPassword] = useState('')            // never stored in LS
  const [domain, setDomain]     = useState(saved.domain || '')

  const [filterName, setFilterName] = useState('default')
  const [savedFilters, setSavedFilters] = useState([])

  const [showPw, setShowPw]     = useState(false)
  const [saving, setSaving]     = useState(false)
  const [testing, setTesting]   = useState(false)
  const [clearing, setClearing] = useState(false)

  // Sync progress state
  const [syncState, setSyncState] = useState({ status: 'idle', progress: 0, total: 0, table_count: 0, error: '' })
  const pollRef = useRef(null)

  // Poll backend for sync progress
  function startPolling() {
    if (pollRef.current) return
    pollRef.current = setInterval(async () => {
      try {
        const s = await api.getSyncStatus()
        setSyncState(s)
        if (s.status === 'done' || s.status === 'error' || s.status === 'idle') {
          stopPolling()
          if (s.status === 'done') setFilterActive(true)
        }
      } catch (e) {
        stopPolling()
      }
    }, 800)
  }

  function stopPolling() {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
  }

  // Stop polling when dialog closes
  useEffect(() => {
    if (!open) stopPolling()
  }, [open])

  // Cleanup on unmount
  useEffect(() => () => stopPolling(), [])

  // Load current config from backend when dialog opens
  useEffect(() => {
    if (!open) return
    api.getConfig().then(cfg => {
      if (cfg.host)     setHost(cfg.host)
      if (cfg.username) setUsername(cfg.username)
      if (cfg.domain)   setDomain(cfg.domain)
    }).catch(() => {})
    // Also fetch current sync state so the filter badge stays correct
    api.getSyncStatus().then(s => {
      setSyncState(s)
      if (s.status === 'running' || s.status === 'starting') {
        setFilterActive(false)
        startPolling()
      } else if (s.status === 'done') {
        setFilterActive(true)
      }
    }).catch(() => {})

    // Load saved filter list
    api.listTableFilters().then(r => setSavedFilters(r.filters || [])).catch(() => {})
  }, [open])  // eslint-disable-line react-hooks/exhaustive-deps

  const [connStatus, setConnStatus] = useState(null)
  const [saveMsg, setSaveMsg]       = useState('')
  const [filterActive, setFilterActive] = useState(false)
  const [filterMsg, setFilterMsg]   = useState('')

  async function handleSave() {
    setSaving(true)
    setSaveMsg('')
    try {
      await api.setConfig(host.trim(), username.trim(), password, domain.trim())
      localStorage.setItem(LS_KEY, JSON.stringify({
        host: host.trim(), username: username.trim(), domain: domain.trim(),
      }))
      setSaveMsg('Settings saved.')
      // refresh saved filters list
      const r = await api.listTableFilters().catch(() => ({}))
      setSavedFilters(r.filters || [])
      // Close dialog after a brief delay to show the success message
      setTimeout(onClose, 500)
    } catch (e) {
      setSaveMsg('Save failed: ' + (e.message || ''))
    } finally {
      setSaving(false)
    }
  }

  async function handleTest() {
    setTesting(true)
    setConnStatus(null)
    await api.setConfig(host.trim(), username.trim(), password, domain.trim()).catch(() => {})
    try {
      const r = await api.testConnection()
      setConnStatus({ ok: r.status === 'ok', detail: r.status === 'ok' ? 'Connection successful!' : r.detail })
    } catch (e) {
      const detail = e.response?.data?.detail || e.message || 'Connection failed'
      setConnStatus({ ok: false, detail })
    } finally {
      setTesting(false)
    }
  }

  async function handleSync() {
    // Save current config first so backend has the right domain
    await api.setConfig(host.trim(), username.trim(), password, domain.trim()).catch(() => {})
    setSyncState({ status: 'starting', progress: 0, total: 0, table_count: 0, error: '' })
    setFilterActive(false)
    try {
      await api.syncTables()
      startPolling()
    } catch (e) {
      const detail = e.response?.data?.detail || e.message || 'Failed to start sync'
      setSyncState({ status: 'error', progress: 0, total: 0, table_count: 0, error: detail })
    }
  }

  async function handleClearFilter() {
    setClearing(true)
    try {
      await api.clearTableFilter()
      setFilterActive(false)
      setSyncState({ status: 'idle', progress: 0, total: 0, table_count: 0, error: '' })
      setFilterMsg('')
    } catch (e) {
      console.error(e)
    } finally {
      setClearing(false)
    }
  }

  async function handleSaveFilter() {
    if (!filterActive) return
    try {
      const r = await api.saveTableFilter(filterName)
      setFilterMsg(`Filter saved (${r.table_count} tables) as "${r.name}"`)
      setSavedFilters(prev => (prev.includes(r.name) ? prev : [...prev, r.name]))
    } catch (e) {
      const detail = e.response?.data?.detail || e.message || 'Save failed'
      setFilterMsg(detail)
    }
  }

  async function handleLoadFilter(name) {
    try {
      const r = await api.loadTableFilter(name)
      if (r.status === 'loaded') {
        setFilterActive(true)
        setFilterMsg(`Loaded saved filter (${r.table_count} tables)`)
        setFilterName(r.name)
      } else {
        setFilterMsg('No saved filter found')
      }
    } catch (e) {
      const detail = e.response?.data?.detail || e.message || 'Load failed'
      setFilterMsg(detail)
    }
  }

  async function handleDeleteFilter(name) {
    try {
      await api.deleteTableFilter(name)
      setSavedFilters(prev => prev.filter(f => f !== name))
      setFilterMsg(`Deleted filter "${name}"`)
      if (filterName === name) setFilterName('default')
    } catch (e) {
      const detail = e.response?.data?.detail || e.message || 'Delete failed'
      setFilterMsg(detail)
    }
  }

  const canSave = host.trim() && username.trim()

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <SettingsIcon color="primary" />
        OTM Connection Settings
      </DialogTitle>

      <DialogContent dividers>
        <Stack spacing={2.5}>

          {/* ── Host ──────────────────────────────────────────────────────── */}
          <TextField
            label="OTM Host URL"
            placeholder="https://otmgtm-test-xxx.otmgtm.us-ashburn-1.ocs.oraclecloud.com"
            value={host}
            onChange={e => setHost(e.target.value)}
            fullWidth
            size="small"
            helperText="Host only — do not include /GC3/… path"
          />

          {/* ── Username ──────────────────────────────────────────────────── */}
          <TextField
            label="Username"
            placeholder="FFD.INTEGRATION_REST"
            value={username}
            onChange={e => setUsername(e.target.value)}
            fullWidth
            size="small"
          />

          {/* ── Password ──────────────────────────────────────────────────── */}
          <TextField
            label="Password"
            type={showPw ? 'text' : 'password'}
            value={password}
            onChange={e => setPassword(e.target.value)}
            fullWidth
            size="small"
            placeholder="Leave blank to keep existing password"
            InputProps={{
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton size="small" onClick={() => setShowPw(v => !v)} edge="end">
                    {showPw ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
                  </IconButton>
                </InputAdornment>
              ),
            }}
          />

          {/* ── Domain ────────────────────────────────────────────────────── */}
          <TextField
            label="Domain Name"
            placeholder="FFD"
            value={domain}
            onChange={e => setDomain(e.target.value)}
            fullWidth
            size="small"
            helperText={
              domain
                ? `Used to sync/filter tables (does not affect generated SQL)`
                : 'Used to filter tables when syncing from OTM'
            }
          />

          <TextField
            label="Filter name"
            placeholder="default"
            value={filterName}
            onChange={e => setFilterName(e.target.value)}
            fullWidth
            size="small"
            helperText="Choose a name for the saved table filter (e.g., 'prod', 'dev')"
            sx={{ mt: 1 }}
          />

          {savedFilters.length > 0 && (
            <Box sx={{ mt: 1 }}>
              <Typography variant="caption" color="text.secondary">
                Saved filters (click to load/delete):
              </Typography>
              <Box sx={{ mt: 0.5, display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {savedFilters.map(f => (
                  <Chip
                    key={f}
                    label={f}
                    size="small"
                    variant={f === filterName ? 'filled' : 'outlined'}
                    onClick={() => {
                      setFilterName(f)
                      handleLoadFilter(f)
                    }}
                    onDelete={() => handleDeleteFilter(f)}
                  />
                ))}
              </Box>
            </Box>
          )}


          {/* ── Status messages ───────────────────────────────────────────── */}
          {saveMsg && (
            <Alert severity={saveMsg.startsWith('Save failed') ? 'error' : 'success'} onClose={() => setSaveMsg('')}>
              {saveMsg}
            </Alert>
          )}
          {connStatus && (
            <Alert
              severity={connStatus.ok ? 'success' : 'error'}
              icon={connStatus.ok ? <CheckCircleIcon /> : <ErrorIcon />}
              onClose={() => setConnStatus(null)}
            >
              {connStatus.detail}
            </Alert>
          )}

          <Divider />

          {/* ── Table filter section ───────────────────────────────────────── */}
          <Box>
            <Typography variant="subtitle2" gutterBottom>
              Table Filter
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Probes each data-dictionary table on OTM using:
              <Box component="pre" sx={{ my: 0.5, p: 1, bgcolor: '#F0F0F0', borderRadius: 1,
                fontFamily: 'monospace', fontSize: 11, whiteSpace: 'pre-wrap' }}>
                {`SELECT 1 FROM <table>\nWHERE domain_name = '${domain || '<domain>'}'\nAND rownum = 1`}
              </Box>
              Tables that return a result are included; all others are hidden from the query builder.
            </Typography>

            {/* Progress bar (shown while running) */}
            {(syncState.status === 'running' || syncState.status === 'starting') && (
              <Box sx={{ mb: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">
                    Checking tables…
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {syncState.progress} / {syncState.total || '?'}
                  </Typography>
                </Stack>
                <LinearProgress
                  variant={syncState.total > 0 ? 'determinate' : 'indeterminate'}
                  value={syncState.total > 0 ? (syncState.progress / syncState.total) * 100 : undefined}
                />
              </Box>
            )}

            <Stack direction="row" spacing={1} alignItems="center">
              <Button
                variant="outlined"
                size="small"
                startIcon={
                  syncState.status === 'running' || syncState.status === 'starting'
                    ? <CircularProgress size={14} />
                    : <SyncIcon />
                }
                onClick={handleSync}
                disabled={syncState.status === 'running' || syncState.status === 'starting' || !canSave || !domain.trim()}
              >
                {syncState.status === 'running' ? 'Syncing…' : 'Sync Tables from OTM'}
              </Button>
              {filterActive && (
                <Button
                  variant="text"
                  size="small"
                  color="error"
                  startIcon={clearing ? <CircularProgress size={14} /> : <ClearIcon />}
                  onClick={handleClearFilter}
                  disabled={clearing}
                >
                  Clear Filter
                </Button>
              )}
              {filterActive && syncState.status === 'done' && (
                <Chip label={`${syncState.table_count} tables`} color="primary" size="small" />
              )}
              <Button
                variant="text"
                size="small"
                onClick={handleSaveFilter}
                disabled={!filterActive}
              >
                Save Filter
              </Button>
              <Button
                variant="text"
                size="small"
                onClick={handleLoadFilter}
              >
                Load Saved Filter
              </Button>
            </Stack>

            {syncState.status === 'error' && (
              <Alert severity="error" sx={{ mt: 1 }}>
                {syncState.error}
              </Alert>
            )}
            {syncState.status === 'done' && filterActive && (
              <Alert severity="success" sx={{ mt: 1 }}>
                {syncState.table_count} tables match domain <strong>{domain}</strong> in OTM.
                All others are hidden from the query builder.
              </Alert>
            )}
            {filterMsg && (
              <Alert severity="info" sx={{ mt: 1 }} onClose={() => setFilterMsg('')}>
                {filterMsg}
              </Alert>
            )}
            {!domain.trim() && (
              <Alert severity="warning" sx={{ mt: 1 }}>
                Set a Domain Name above before syncing.
              </Alert>
            )}
          </Box>
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 2, gap: 1 }}>
        <Button
          variant="outlined"
          size="small"
          startIcon={testing ? <CircularProgress size={14} color="inherit" /> : <CheckCircleIcon />}
          onClick={handleTest}
          disabled={testing || !canSave}
        >
          Test Connection
        </Button>
        <Box sx={{ flexGrow: 1 }} />
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          onClick={handleSave}
          disabled={saving || !canSave}
        >
          {saving ? <CircularProgress size={18} color="inherit" /> : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
