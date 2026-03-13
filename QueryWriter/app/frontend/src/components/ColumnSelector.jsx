/**
 * ColumnSelector.jsx
 * Lets the user pick which columns to include in the SELECT clause,
 * organized per table with search and select-all helpers.
 */
import React, { useState, useEffect } from 'react'
import {
  Box, Accordion, AccordionSummary, AccordionDetails,
  Typography, Checkbox, FormControlLabel, Stack,
  TextField, Chip, Button, CircularProgress,
  Tooltip, Badge,
} from '@mui/material'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import TableChartIcon from '@mui/icons-material/TableChart'
import { api } from '../api'

export default function ColumnSelector({ tables, selectedColumns, onChange }) {
  // tableData: { TABLE: { columns: [], primary_keys: [] } }
  const [tableData, setTableData] = useState({})
  const [loading, setLoading]   = useState(false)
  const [search, setSearch]     = useState({})   // per-table search string

  // Load columns for all tables whenever the table list changes
  useEffect(() => {
    if (!tables || tables.length === 0) return
    const missing = tables.filter(t => !tableData[t])
    if (missing.length === 0) return

    setLoading(true)
    api.getBatchColumns(tables)
      .then(resp => {
        const newData = { ...tableData, ...resp.tables }
        setTableData(newData)
      })
      .catch(console.error)
      .finally(() => setLoading(false))
  }, [tables])  // eslint-disable-line react-hooks/exhaustive-deps

  function toggleCol(table, colName) {
    const current = new Set(selectedColumns[table] || [])
    if (current.has(colName)) current.delete(colName)
    else current.add(colName)
    onChange({ ...selectedColumns, [table]: [...current] })
  }

  function selectAll(table) {
    const td = tableData[table]
    if (!td) return
    onChange({ ...selectedColumns, [table]: td.columns.map(c => c.name) })
  }

  function clearAll(table) {
    onChange({ ...selectedColumns, [table]: [] })
  }

  function selectPKs(table) {
    const td = tableData[table]
    if (!td) return
    onChange({ ...selectedColumns, [table]: [...(td.primary_keys || [])] })
  }

  if (loading) {
    return (
      <Box sx={{ p: 2, textAlign: 'center' }}>
        <CircularProgress size={24} />
        <Typography variant="body2" sx={{ mt: 1 }}>Loading column definitions…</Typography>
      </Box>
    )
  }

  if (!tables || tables.length === 0) return null

  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 1, color: 'text.secondary' }}>
        Select columns for the SELECT clause (leave unselected to include all from that table)
      </Typography>

      {tables.map(table => {
        const td = tableData[table]
        const selSet = new Set(selectedColumns[table] || [])
        const q = (search[table] || '').toLowerCase()
        const visibleCols = td ? td.columns.filter(c =>
          !q || c.name.toLowerCase().includes(q) || (c.description || '').toLowerCase().includes(q)
        ) : []
        const selCount = selSet.size

        return (
          <Accordion key={table} disableGutters elevation={0}
            sx={{ border: '1px solid #E0E0E0', mb: 0.5, borderRadius: '6px !important', overflow: 'hidden' }}>
            <AccordionSummary expandIcon={<ExpandMoreIcon />}
              sx={{ bgcolor: selCount > 0 ? '#E3F2FD' : '#FAFAFA', minHeight: 44 }}>
              <Stack direction="row" alignItems="center" gap={1} sx={{ width: '100%', pr: 1 }}>
                <TableChartIcon fontSize="small" color="primary" />
                <Typography variant="body2" fontWeight={600} sx={{ flexGrow: 1 }}>
                  {table}
                </Typography>
                {selCount > 0 && (
                  <Chip label={`${selCount} selected`} size="small" color="primary" />
                )}
                {td && (
                  <Typography variant="caption" color="text.secondary">
                    {td.columns.length} cols
                  </Typography>
                )}
              </Stack>
            </AccordionSummary>

            <AccordionDetails sx={{ p: 1.5 }}>
              {!td ? (
                <CircularProgress size={16} />
              ) : (
                <>
                  {/* Quick action buttons */}
                  <Stack direction="row" spacing={0.5} sx={{ mb: 1 }}>
                    <Button size="small" variant="outlined" onClick={() => selectAll(table)}>All</Button>
                    <Button size="small" variant="outlined" onClick={() => clearAll(table)}>Clear</Button>
                    <Button size="small" variant="outlined" color="secondary" onClick={() => selectPKs(table)}>
                      PK only
                    </Button>
                  </Stack>

                  {/* Search */}
                  <TextField
                    size="small"
                    placeholder="Filter columns…"
                    value={search[table] || ''}
                    onChange={e => setSearch(s => ({ ...s, [table]: e.target.value }))}
                    fullWidth
                    sx={{ mb: 1 }}
                  />

                  {/* Column list */}
                  <Box sx={{
                    maxHeight: 220, overflowY: 'auto',
                    display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                    gap: 0.25,
                  }}>
                    {visibleCols.map(col => {
                      const isPK = (td.primary_keys || []).includes(col.name)
                      return (
                        <Tooltip
                          key={col.name}
                          title={col.description || ''}
                          placement="top"
                          arrow
                        >
                          <FormControlLabel
                            control={
                              <Checkbox
                                size="small"
                                checked={selSet.has(col.name)}
                                onChange={() => toggleCol(table, col.name)}
                                sx={{ py: 0.25 }}
                              />
                            }
                            label={
                              <Stack direction="row" alignItems="center" gap={0.5}>
                                <Typography variant="caption" fontFamily="monospace">
                                  {col.name}
                                </Typography>
                                {isPK && (
                                  <Chip label="PK" size="small"
                                    sx={{ height: 14, fontSize: 9, bgcolor: '#FFF3E0', color: '#E65100' }} />
                                )}
                                <Typography variant="caption" color="text.disabled" fontSize={10}>
                                  {col.dataType}
                                </Typography>
                              </Stack>
                            }
                            sx={{ mx: 0, '& .MuiFormControlLabel-label': { lineHeight: 1 } }}
                          />
                        </Tooltip>
                      )
                    })}
                  </Box>
                </>
              )}
            </AccordionDetails>
          </Accordion>
        )
      })}
    </Box>
  )
}
