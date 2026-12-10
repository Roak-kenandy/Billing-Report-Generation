import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  FormControl,
  InputLabel,
  MenuItem,
  Pagination,
  Paper,
  Select,
  Skeleton,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { GetApp } from '@mui/icons-material';
import FilterAltIcon from '@mui/icons-material/FilterAlt';
import ClearIcon from '@mui/icons-material/Clear';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { format } from 'date-fns';
import { getApiBaseUrl, getAuthHeaders } from '../../utils/auth';

const TABS = [
  {
    id: 'disconnected',
    label: 'Disconnected Reports',
    endpoint: 'finance-reports/disconnected',
    csvFilename: 'disconnected-reports.csv',
    description: 'Inactive customers with no effective or paused package. Churned subscriptions are excluded.',
    columns: [
      'Status', 'Address', 'City', 'Island', 'First Name', 'Middle Name', 'Last Name',
      'Company Name', 'Contact Code', 'Email Address', 'Phone', 'Account Balance',
      'Wallet Balance', 'Account', 'Service Provider', 'Tag 1', 'Contact Category',
      'Subscription Period From Date',
    ],
  },
  {
    id: 'future',
    label: 'Future Disconnection',
    endpoint: 'finance-reports/future-disconnection',
    csvFilename: 'future-disconnection-report.csv',
    description: '',
    columns: [
      'Address', 'City', 'Island', 'First Name', 'Middle Name', 'Last Name', 'Company Name',
      'Contact Code', 'Email Address', 'Phone', 'Account Balance', 'Wallet Balance', 'Account',
      'Service Provider', 'Tag 1', 'Contact Category', 'Subscription Period From Date',
      'Subscription Period To Date', 'Remaining Days Till Expiration',
      'Future Remaining Days Till Expiration', 'Future Subscription Period From Date',
      'Future Subscription Period To Date',
    ],
  },
  {
    id: 'active',
    label: 'Active Customer Report',
    endpoint: 'finance-reports/active-customers',
    csvFilename: 'active-customer-report.csv',
    description: 'Customers with an effective or paused package whose period overlaps the selected dates. The period starts from the latest live package.',
    columns: [
      'Status', 'Address', 'City', 'Island', 'First Name', 'Middle Name', 'Last Name',
      'Company Name', 'Contact Code', 'Email Address', 'Phone', 'Account Balance',
      'Wallet Balance', 'Account', 'Service Provider', 'Tag 1', 'Contact Category',
      'Subscription Period From Date',
    ],
  },
];

const EMPTY_FILTERS = { search: '', atoll: '', island: '', startDate: '', endDate: '', remainingDays: '', futureRemainingDays: '' };

const DisconnectedReports = () => {
  const [tabIndex, setTabIndex] = useState(0);
  const [reports, setReports] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, totalItems: 0, totalPages: 0 });
  const [searchTerm, setSearchTerm] = useState('');
  const [startDate, setStartDate] = useState(null);
  const [endDate, setEndDate] = useState(null);
  const [remainingDays, setRemainingDays] = useState('');
  const [futureRemainingDays, setFutureRemainingDays] = useState('');
  const [loading, setLoading] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState('');
  const [filtersApplied, setFiltersApplied] = useState(true);
  const [appliedFilters, setAppliedFilters] = useState(EMPTY_FILTERS);
  const [atolls, setAtolls] = useState([]);
  const [selectedAtoll, setSelectedAtoll] = useState('');
  const [selectedIsland, setSelectedIsland] = useState('');
  const requestIdRef = useRef(0);

  const tab = TABS[tabIndex];
  const API_URL = getApiBaseUrl();

  useEffect(() => {
    const fetchAtolls = async () => {
      try {
        const response = await fetch(`${API_URL}/getAtolls`, { headers: getAuthHeaders() });
        const data = await response.json();
        setAtolls(data.data || []);
      } catch (err) {
        console.error('Error fetching atolls:', err);
      }
    };
    fetchAtolls();
  }, [API_URL]);

  const buildQuery = useCallback((filters, page, limit, format) => {
    let url = `${API_URL}/${tab.endpoint}?page=${page}&limit=${limit}&format=${format}`;
    if (filters.startDate) url += `&startDate=${encodeURIComponent(filters.startDate)}`;
    if (filters.endDate) url += `&endDate=${encodeURIComponent(filters.endDate)}`;
    if (filters.remainingDays !== '' && filters.remainingDays != null) {
      url += `&remainingDays=${encodeURIComponent(filters.remainingDays)}`;
    }
    if (filters.futureRemainingDays !== '' && filters.futureRemainingDays != null) {
      url += `&futureRemainingDays=${encodeURIComponent(filters.futureRemainingDays)}`;
    }
    if (filters.search) url += `&search=${encodeURIComponent(filters.search)}`;
    if (filters.atoll) url += `&atoll=${encodeURIComponent(filters.atoll)}`;
    if (filters.island) url += `&island=${encodeURIComponent(filters.island)}`;
    return url;
  }, [API_URL, tab.endpoint]);

  const fetchReports = useCallback(async (filters, page, limit) => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(buildQuery(filters, page, limit, 'json'), {
        headers: getAuthHeaders(),
      });
      const data = await response.json();
      if (requestId !== requestIdRef.current) return;
      if (!response.ok) throw new Error(data.message || 'Failed to fetch report');
      setReports(data.data || []);
      setPagination((prev) => ({
        ...prev,
        page,
        limit,
        totalItems: data.pagination?.totalItems || 0,
        totalPages: data.pagination?.totalPages || 0,
      }));
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setReports([]);
      setError(err.message);
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [buildQuery]);

  useEffect(() => {
    if (!filtersApplied) return;
    fetchReports(appliedFilters, pagination.page, pagination.limit);
  }, [filtersApplied, fetchReports, appliedFilters, pagination.page, pagination.limit]);

  const resolveLocation = () => {
    const atollName = selectedAtoll
      ? atolls.find((item) => item.atolls_id === selectedAtoll)?.atolls_name || ''
      : '';
    const islandName = selectedAtoll && selectedIsland
      ? atolls.find((item) => item.atolls_id === selectedAtoll)
        ?.islands.find((item) => item.islands_id === selectedIsland)?.islands_name || ''
      : '';
    return { atollName, islandName };
  };

  const handleFilter = () => {
    if (tab.id === 'active') {
      if (!startDate || !endDate) {
        setError('Start date and end date are required.');
        return;
      }
      if (startDate > endDate) {
        setError('Start date must be on or before the end date.');
        return;
      }
    }
    const daysValue = String(remainingDays).trim();
    const futureDaysValue = String(futureRemainingDays).trim();
    if (tab.id === 'future' && daysValue !== '' && !/^\d+$/.test(daysValue)) {
      setError('Remaining days must be a whole number, for example 7.');
      return;
    }
    if (tab.id === 'future' && futureDaysValue !== '' && !/^\d+$/.test(futureDaysValue)) {
      setError('Future remaining days must be a whole number, for example 37.');
      return;
    }
    const { atollName, islandName } = resolveLocation();
    setError('');
    setAppliedFilters({
      startDate: tab.id === 'active' && startDate ? format(startDate, 'yyyy-MM-dd') : '',
      endDate: tab.id === 'active' && endDate ? format(endDate, 'yyyy-MM-dd') : '',
      remainingDays: tab.id === 'future' ? daysValue : '',
      futureRemainingDays: tab.id === 'future' ? futureDaysValue : '',
      search: searchTerm.trim(),
      atoll: atollName,
      island: islandName,
    });
    setFiltersApplied(true);
    setPagination((prev) => ({ ...prev, page: 1 }));
  };

  const handleClearFilter = () => {
    setStartDate(null);
    setEndDate(null);
    setRemainingDays('');
    setFutureRemainingDays('');
    setSearchTerm('');
    setSelectedAtoll('');
    setSelectedIsland('');
    setAppliedFilters(EMPTY_FILTERS);
    setReports([]);
    setError('');
    setPagination({ page: 1, limit: 10, totalItems: 0, totalPages: 0 });
    setFiltersApplied(tab.id !== 'active');
  };

  const handleTabChange = (_, nextIndex) => {
    const nextTab = TABS[nextIndex];
    setTabIndex(nextIndex);
    setReports([]);
    setError('');
    setRemainingDays('');
    setFutureRemainingDays('');
    setPagination({ page: 1, limit: 10, totalItems: 0, totalPages: 0 });
    if (nextTab.id === 'active') {
      setFiltersApplied(false);
      return;
    }
    const { atollName, islandName } = resolveLocation();
    setAppliedFilters({
      search: searchTerm.trim(),
      atoll: atollName,
      island: islandName,
      startDate: '',
      endDate: '',
        remainingDays: '',
        futureRemainingDays: '',
    });
    setFiltersApplied(true);
  };

  const handleDownload = async () => {
    setIsDownloading(true);
    setError('');
    try {
      const response = await fetch(buildQuery(appliedFilters, 1, 10, 'csv'), {
        headers: getAuthHeaders(),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.message || 'Failed to download CSV');
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = tab.csvFilename;
      link.click();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <Box sx={{ p: 3, display: 'flex', flexDirection: 'column', height: 'calc(100vh - 37px)', overflow: 'hidden', background: '#f9fafb' }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1, gap: 2 }}>
        <Typography variant="h5" sx={{ fontWeight: 600, color: '#1e3a8a' }}>
          Disconnected Reports
        </Typography>
        <Button
          variant="contained"
          startIcon={<GetApp />}
          disabled={isDownloading || loading || !filtersApplied}
          onClick={handleDownload}
          sx={{ backgroundColor: '#1e3a8a', flexShrink: 0 }}
        >
          {isDownloading ? 'Downloading...' : 'Download CSV'}
        </Button>
      </Box>

      <Tabs
        value={tabIndex}
        onChange={handleTabChange}
        sx={{ mb: 1, borderBottom: '1px solid #e2e8f0', '& .MuiTab-root': { textTransform: 'none', fontWeight: 600 }, '& .Mui-selected': { color: '#1e3a8a' }, '& .MuiTabs-indicator': { backgroundColor: '#1e3a8a' } }}
      >
        {TABS.map((item) => <Tab key={item.id} label={item.label} />)}
      </Tabs>

      {tab.description ? <Alert severity="info" sx={{ mb: 2 }}>{tab.description}</Alert> : null}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <LocalizationProvider dateAdapter={AdapterDateFns}>
      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 2, p: 2, backgroundColor: '#fff', borderRadius: 2 }}>
        {tab.id === 'active' && (
          <>
            <DatePicker label="Start Date *" value={startDate} onChange={setStartDate} slotProps={{ textField: { size: 'small', required: true } }} />
            <DatePicker label="End Date *" value={endDate} onChange={setEndDate} slotProps={{ textField: { size: 'small', required: true } }} />
          </>
        )}
        {tab.id === 'future' && (
          <>
            <TextField
              label="Remaining Days Till Expiration"
              type="number"
              size="small"
              value={remainingDays}
              onChange={(e) => setRemainingDays(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleFilter(); }}
              inputProps={{ min: 0 }}
              placeholder="7"
              sx={{ minWidth: 260 }}
            />
            <TextField
              label="Future Remaining Days Till Expiration"
              type="number"
              size="small"
              value={futureRemainingDays}
              onChange={(e) => setFutureRemainingDays(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleFilter(); }}
              inputProps={{ min: 0 }}
              placeholder="37"
              sx={{ minWidth: 300 }}
            />
          </>
        )}
        <TextField
          label="Search"
          size="small"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') handleFilter(); }}
          placeholder="Name, account, phone, code"
        />
        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel>Atoll</InputLabel>
          <Select
            label="Atoll"
            value={selectedAtoll}
            onChange={(e) => { setSelectedAtoll(e.target.value); setSelectedIsland(''); }}
          >
            <MenuItem value="">All</MenuItem>
            {atolls.map((atoll) => (
              <MenuItem key={atoll.atolls_id} value={atoll.atolls_id}>{atoll.atolls_name}</MenuItem>
            ))}
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel>Island</InputLabel>
          <Select
            label="Island"
            value={selectedIsland}
            onChange={(e) => setSelectedIsland(e.target.value)}
            disabled={!selectedAtoll}
          >
            <MenuItem value="">All</MenuItem>
            {(atolls.find((item) => item.atolls_id === selectedAtoll)?.islands || []).map((island) => (
              <MenuItem key={island.islands_id} value={island.islands_id}>{island.islands_name}</MenuItem>
            ))}
          </Select>
        </FormControl>
        <Button variant="contained" startIcon={<FilterAltIcon />} onClick={handleFilter}>Filter</Button>
        <Button variant="outlined" startIcon={<ClearIcon />} onClick={handleClearFilter}>Clear</Button>
        <Typography sx={{ alignSelf: 'center', color: '#64748b', ml: 'auto' }}>
          {!filtersApplied ? '' : loading ? 'Loading...' : `${pagination.totalItems.toLocaleString()} customers`}
        </Typography>
      </Box>
      </LocalizationProvider>

      <Box sx={{ flex: 1, overflow: 'hidden', borderRadius: 2, backgroundColor: '#fff' }}>
        <TableContainer component={Paper} sx={{ height: '100%', overflow: 'auto' }}>
          <Table stickyHeader size="small" sx={{ minWidth: 2200 }}>
            <TableHead>
              <TableRow>
                {tab.columns.map((column) => (
                  <TableCell key={column} sx={{ fontWeight: 600, background: 'linear-gradient(90deg, #1e3a8a, #1e40af)', color: '#fff', whiteSpace: 'nowrap' }}>
                    {column}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {!filtersApplied ? (
                <TableRow>
                  <TableCell colSpan={tab.columns.length} align="center" sx={{ py: 4 }}>
                    {tab.id === 'future'
                      ? 'Enter remaining days, for example 45, then click Filter.'
                      : 'Choose a start date and an end date, then click Filter.'}
                  </TableCell>
                </TableRow>
              ) : loading ? (
                [...Array(8)].map((_, i) => (
                  <TableRow key={i}>
                    {tab.columns.map((column) => <TableCell key={column}><Skeleton /></TableCell>)}
                  </TableRow>
                ))
              ) : reports.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={tab.columns.length} align="center" sx={{ py: 4 }}>
                    No records found.
                  </TableCell>
                </TableRow>
              ) : (
                reports.map((row, index) => (
                  <TableRow key={`${row.Account || 'row'}-${index}`} hover>
                    {tab.columns.map((column) => (
                      <TableCell key={column} sx={{ whiteSpace: 'nowrap', maxWidth: 240 }} title={row[column] != null ? String(row[column]) : ''}>
                        {row[column] ?? ''}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Box>

      {filtersApplied && (
      <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2 }}>
        <Pagination
          count={pagination.totalPages || 1}
          page={pagination.page}
          onChange={(_, value) => setPagination((prev) => ({ ...prev, page: value }))}
          color="primary"
          showFirstButton
          showLastButton
        />
      </Box>
      )}
    </Box>
  );
};

export default DisconnectedReports;
