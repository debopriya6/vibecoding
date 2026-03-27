import React, { useState } from 'react'
import {
  Box, CssBaseline, AppBar, Toolbar, Typography,
  Tab, Tabs, Paper, createTheme, ThemeProvider,
  Tooltip, IconButton, Chip,
} from '@mui/material'
import StorageIcon from '@mui/icons-material/Storage'
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh'
import SmartToyIcon from '@mui/icons-material/SmartToy'
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'
import SettingsIcon from '@mui/icons-material/Settings'
import AssistedMode from './components/AssistedMode'
import AutomatedMode from './components/AutomatedMode'
import SQLPane from './components/SQLPane'
import ConfigDialog from './components/ConfigDialog'

const theme = createTheme({
  palette: {
    primary:   { main: '#1565C0' },
    secondary: { main: '#FF6F00' },
    background: { default: '#F4F6FA', paper: '#FFFFFF' },
  },
  typography: {
    fontFamily: '"Roboto", sans-serif',
    h6: { fontWeight: 700 },
  },
  shape: { borderRadius: 8 },
})

export default function App() {
  const [tab, setTab] = useState(0)
  const [sql, setSql] = useState('')
  const [configOpen, setConfigOpen] = useState(false)

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>

        {/* ── App Bar ───────────────────────────────────────────────────── */}
        <AppBar position="sticky" elevation={2} sx={{ bgcolor: '#1565C0' }}>
          <Toolbar gap={1}>
            <StorageIcon sx={{ mr: 1 }} />
            <Typography variant="h6" sx={{ flexGrow: 1 }}>
              OTM Query Writer
            </Typography>
            <Chip
              label="Oracle Transportation Management"
              size="small"
              sx={{ bgcolor: 'rgba(255,255,255,0.15)', color: '#fff' }}
            />
            <Tooltip title="OTM Connection Settings">
              <IconButton color="inherit" size="small" sx={{ ml: 1 }}
                onClick={() => setConfigOpen(true)}>
                <SettingsIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title="Generates Oracle SQL queries by traversing the OTM data dictionary graph">
              <IconButton color="inherit" size="small">
                <InfoOutlinedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Toolbar>
          <Tabs
            value={tab}
            onChange={(_, v) => setTab(v)}
            textColor="inherit"
            indicatorColor="secondary"
            sx={{ px: 2, borderTop: '1px solid rgba(255,255,255,0.1)' }}
          >
            <Tab
              icon={<SmartToyIcon fontSize="small" />}
              iconPosition="start"
              label="Assisted Query"
            />
            <Tab
              icon={<AutoFixHighIcon fontSize="small" />}
              iconPosition="start"
              label="Lazy Query"
            />
          </Tabs>
        </AppBar>

        {/* ── Main content ──────────────────────────────────────────────── */}
        <Box sx={{ p: 2, pb: sql ? 0 : 2 }}>
          {tab === 0 && <AssistedMode onQueryReady={setSql} />}
          {tab === 1 && <AutomatedMode onQueryReady={setSql} />}
        </Box>

        {/* ── SQL Pane (pinned to bottom when query present) ─────────────── */}
        {sql && (
          <Paper
            elevation={8}
            sx={{
              position: 'sticky',
              bottom: 0,
              mx: 2,
              mb: 2,
              borderTop: '3px solid',
              borderColor: 'secondary.main',
            }}
          >
            <SQLPane sql={sql} onClear={() => setSql('')} />
          </Paper>
        )}

        {/* ── OTM Config Dialog ─────────────────────────────────────────── */}
        <ConfigDialog open={configOpen} onClose={() => setConfigOpen(false)} />
      </Box>
    </ThemeProvider>
  )
}
