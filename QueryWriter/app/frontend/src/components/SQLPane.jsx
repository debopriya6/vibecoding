/**
 * SQLPane.jsx
 * Displays the generated Oracle SQL with copy-to-clipboard, clear, and
 * "Test on OTM" buttons.
 */
import React, { useState } from 'react'
import {
  Box, Typography, IconButton, Tooltip, Chip, Collapse,
  Divider, Button, Stack, Dialog, DialogTitle, DialogContent,
  DialogActions, CircularProgress, Alert,
} from '@mui/material'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import CheckIcon from '@mui/icons-material/Check'
import CloseIcon from '@mui/icons-material/Close'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import ExpandLessIcon from '@mui/icons-material/ExpandLess'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import { api } from '../api'

/* ── Minimal SQL keyword highlighter ─────────────────────────────────────── */
const KEYWORDS = new Set([
  'SELECT', 'FROM', 'JOIN', 'ON', 'AND', 'WHERE', 'ORDER', 'BY',
  'GROUP', 'HAVING', 'INNER', 'LEFT', 'RIGHT', 'OUTER', 'FULL',
  'DISTINCT', 'AS',
])

function highlightSQL(sql) {
  return sql.split('\n').map((line, li) => {
    const tokens = line.split(/(\s+|,|;|=|\(|\))/)
    return (
      <span key={li}>
        {tokens.map((token, ti) => {
          const upper = token.trim().toUpperCase()
          if (KEYWORDS.has(upper)) {
            return <span key={ti} style={{ color: '#1565C0', fontWeight: 600 }}>{token}</span>
          }
          if (token === '=' || token === ',' || token === ';') {
            return <span key={ti} style={{ color: '#E65100' }}>{token}</span>
          }
          return token
        })}
        {'\n'}
      </span>
    )
  })
}

function parseXmlResults(xml) {
  try {
    const dom = new DOMParser().parseFromString(xml, 'application/xml')
    const parseErr = dom.querySelector('parsererror')
    if (parseErr) return null

    const rows = Array.from(dom.querySelectorAll('ROW'))
    if (!rows.length) return null

    const columnSet = new Set()
    const parsedRows = rows.map(r => {
      const obj = {}
      Array.from(r.children).forEach(ch => {
        const key = ch.nodeName
        columnSet.add(key)
        obj[key] = ch.textContent || ''
      })
      return obj
    })

    const columns = Array.from(columnSet)
    return { columns, rows: parsedRows }
  } catch {
    return null
  }
}

function toCsv(columns, rows) {
  const escape = value => {
    if (value == null) return ''
    const s = String(value)
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
    return s
  }
  const header = columns.map(escape).join(',')
  const body = rows
    .map(r => columns.map(c => escape(r[c] || '')).join(','))
    .join('\n')
  return `${header}\n${body}`
}

export default function SQLPane({ sql, onClear }) {
  const [copied, setCopied]         = useState(false)
  const [expanded, setExpanded]     = useState(true)
  const [testing, setTesting]       = useState(false)
  const [testResult, setTestResult] = useState(null)   // { ok, xml_response, http_status }
  const [testOpen, setTestOpen]     = useState(false)
  const [parsed, setParsed]         = useState(null)   // { columns, rows }

  function handleCopy() {
    navigator.clipboard.writeText(sql).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  async function handleTestOnOTM() {
    setTesting(true)
    setTestResult(null)
    setParsed(null)
    try {
      const r = await api.testQuery(sql)
      setTestResult(r)
      const parsed = parseXmlResults(r.xml_response || '')
      setParsed(parsed)
      setTestOpen(true)
    } catch (err) {
      setTestResult({
        ok: false,
        http_status: err.response?.status ?? 0,
        xml_response: err.response?.data?.detail ?? err.message,
      })
      setParsed(null)
      setTestOpen(true)
    } finally {
      setTesting(false)
    }
  }

  const lineCount = sql.split('\n').length

  return (
    <Box>
      {/* Header bar */}
      <Stack
        direction="row"
        alignItems="center"
        spacing={1}
        sx={{ px: 2, py: 0.75, bgcolor: '#1565C0', color: '#fff', borderRadius: '8px 8px 0 0' }}
      >
        <Typography variant="subtitle2" sx={{ flexGrow: 1, color: 'inherit' }}>
          Generated Oracle SQL
        </Typography>
        <Chip
          label={`${lineCount} lines`}
          size="small"
          sx={{ bgcolor: 'rgba(255,255,255,0.2)', color: '#fff', fontSize: 11 }}
        />
        <Tooltip title={copied ? 'Copied!' : 'Copy to clipboard'}>
          <IconButton
            size="small"
            onClick={handleCopy}
            sx={{ color: copied ? '#A5D6A7' : '#fff' }}
          >
            {copied ? <CheckIcon fontSize="small" /> : <ContentCopyIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
        <Tooltip title={expanded ? 'Collapse' : 'Expand'}>
          <IconButton size="small" onClick={() => setExpanded(e => !e)} sx={{ color: '#fff' }}>
            {expanded ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
        <Tooltip title="Clear query">
          <IconButton size="small" onClick={onClear} sx={{ color: '#fff' }}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>

      <Collapse in={expanded}>
        <Box
          component="pre"
          sx={{
            m: 0,
            p: 2,
            fontFamily: '"Roboto Mono", monospace',
            fontSize: '0.82rem',
            lineHeight: 1.6,
            overflowX: 'auto',
            maxHeight: 320,
            bgcolor: '#FAFAFA',
            borderRadius: '0 0 8px 8px',
            borderTop: '1px solid #E0E0E0',
          }}
        >
          {highlightSQL(sql)}
        </Box>

        <Divider />
        <Box sx={{ px: 2, py: 1, display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
          <Button
            variant="outlined"
            size="small"
            startIcon={copied ? <CheckIcon /> : <ContentCopyIcon />}
            onClick={handleCopy}
            color={copied ? 'success' : 'primary'}
          >
            {copied ? 'Copied!' : 'Copy SQL'}
          </Button>
          <Button
            variant="contained"
            size="small"
            color="secondary"
            startIcon={testing ? <CircularProgress size={14} color="inherit" /> : <PlayArrowIcon />}
            onClick={handleTestOnOTM}
            disabled={testing}
          >
            Test on OTM
          </Button>
        </Box>
      </Collapse>

      {/* ── Test result dialog ────────────────────────────────────────────── */}
      <Dialog open={testOpen} onClose={() => setTestOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          OTM Response
          {testResult && (
            <Chip
              label={testResult.ok ? `HTTP ${testResult.http_status} OK` : `HTTP ${testResult.http_status} Error`}
              color={testResult.ok ? 'success' : 'error'}
              size="small"
              sx={{ ml: 1 }}
            />
          )}
        </DialogTitle>
        <DialogContent dividers>
          {testResult && !testResult.ok && (
            <Alert severity="error" sx={{ mb: 2 }}>
              Request failed. Check OTM settings (⚙ icon) and ensure your credentials and domain are correct.
            </Alert>
          )}

          {parsed ? (
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                {parsed.rows.length} row{parsed.rows.length === 1 ? '' : 's'} returned
              </Typography>
              <Box sx={{ overflowX: 'auto', maxHeight: 420, border: '1px solid #E0E0E0', borderRadius: 1 }}>
                <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                  <thead>
                    <tr>
                      {parsed.columns.map(col => (
                        <th
                          key={col}
                          style={{
                            position: 'sticky',
                            top: 0,
                            background: '#fafafa',
                            borderBottom: '1px solid #ddd',
                            padding: '6px 10px',
                            fontSize: '0.78rem',
                            textAlign: 'left',
                          }}
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.rows.map((row, ri) => (
                      <tr key={ri} style={{ borderBottom: '1px solid #eee' }}>
                        {parsed.columns.map(col => (
                          <td
                            key={col}
                            style={{ padding: '6px 10px', fontSize: '0.78rem', whiteSpace: 'pre-wrap' }}
                          >
                            {row[col] ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Box>
            </Box>
          ) : (
            <Box
              component="pre"
              sx={{
                m: 0,
                p: 1.5,
                fontFamily: '"Roboto Mono", monospace',
                fontSize: '0.78rem',
                lineHeight: 1.5,
                bgcolor: '#F5F5F5',
                borderRadius: 1,
                overflowX: 'auto',
                maxHeight: 420,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all',
              }}
            >
              {testResult?.xml_response || '—'}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          {parsed && (
            <Button
              onClick={() => {
                const csv = toCsv(parsed.columns, parsed.rows)
                const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
                const url = URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = 'otm_test_query.csv'
                a.click()
                URL.revokeObjectURL(url)
              }}
            >
              Export CSV
            </Button>
          )}
          <Button onClick={() => setTestOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}
