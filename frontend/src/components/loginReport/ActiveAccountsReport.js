import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControl,
  InputLabel,
  MenuItem,
  Pagination,
  Select,
  Paper,
  Skeleton,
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
import { getApiBaseUrl, getAuthHeaders } from '../../utils/auth';

const COLUMNS = [
  'Account Number',
  'Name',
  'Customer Code',
  'Phone',
  'Account Status',
  'Tags',
  'Account Balance',
  'Sales Model',
  'Atoll',
  'Island',
  'Has Subscription',
  'Active End Date',
  'Last Package',
];

const ActiveAccountsReport = () => {
  const [reports, setReports] = useState([]);
  const [summary, setSummary] = useState(null);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, totalItems: 0, totalPages: 0 });
  const [searchTerm, setSearchTerm] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [accountStatus, setAccountStatus] = useState('ACTIVE');
  const [appliedStatus, setAppliedStatus] = useState('ACTIVE');
  const [loading, setLoading] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState('');
  const isFetchingRef = useRef(false);

  const API_URL = getApiBaseUrl();

  const buildQuery = useCallback((search, status, page, limit, responseFormat) => {
    let url = `${API_URL}/sales-reports/active-accounts?page=${page}&limit=${limit}&format=${responseFormat}&status=${encodeURIComponent(status)}`;
    if (search) url += `&search=${encodeURIComponent(search)}`;
    return url;
  }, [API_URL]);

  const fetchReports = useCallback(async (search, status, page, limit) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(buildQuery(search, status, page, limit, 'json'), {
        headers: getAuthHeaders(),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Failed to fetch report');
      setReports(data.data || []);
      setSummary(data.summary || null);
      setPagination((prev) => ({
        ...prev,
        page,
        limit,
        totalItems: data.pagination?.totalItems || 0,
        totalPages: data.pagination?.totalPages || 0,
      }));
    } catch (err) {
      setReports([]);
      setSummary(null);
      setError(err.message);
    } finally {
      setLoading(false);
      isFetchingRef.current = false;
    }
  }, [buildQuery]);

  useEffect(() => {
    fetchReports(appliedSearch, appliedStatus, pagination.page, pagination.limit);
  }, [appliedSearch, appliedStatus, pagination.page, pagination.limit, fetchReports]);

  const handleFilter = () => {
    setAppliedSearch(searchTerm.trim());
    setAppliedStatus(accountStatus);
    setPagination((prev) => ({ ...prev, page: 1 }));
  };

  const handleClear = () => {
    setSearchTerm('');
    setAppliedSearch('');
    setAccountStatus('ACTIVE');
    setAppliedStatus('ACTIVE');
    setPagination((prev) => ({ ...prev, page: 1 }));
  };

  const handleDownload = async () => {
    setIsDownloading(true);
    setError('');
    try {
      const response = await fetch(buildQuery(appliedSearch, appliedStatus, 1, 20, 'csv'), {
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
      link.download = appliedStatus === 'TERMINATED'
        ? 'terminated-accounts.csv'
        : appliedStatus === 'ALL'
          ? 'active-and-terminated-accounts.csv'
          : 'active-accounts.csv';
      link.click();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    } finally {
      setIsDownloading(false);
    }
  };

  const formatCell = (column, value) => {
    if (column === 'Account Balance' && value != null && value !== '') {
      const amount = Number(value);
      return Number.isFinite(amount) ? amount.toFixed(2) : value;
    }
    return value ?? '';
  };

  return (
    <Box sx={{ p: 3, display: 'flex', flexDirection: 'column', height: 'calc(100vh - 37px)', overflow: 'hidden', background: '#f9fafb' }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, gap: 2, flexWrap: 'wrap' }}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 600, color: '#1e3a8a' }}>
            Account Status
          </Typography>
          <Typography variant="body2" color="text.secondary">
            CRM accounts by current status. Choose Active, Terminated, or All. All downloads both. Suspended accounts and accounts with no status are excluded.
          </Typography>
        </Box>
        <Button
          variant="contained"
          startIcon={<GetApp />}
          disabled={isDownloading || loading}
          onClick={handleDownload}
          sx={{ backgroundColor: '#1e3a8a' }}
        >
          {isDownloading ? 'Downloading...' : 'Download CSV'}
        </Button>
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 2, p: 2, backgroundColor: '#fff', borderRadius: 2 }}>
        <FormControl size="small" sx={{ minWidth: 180 }}>
          <InputLabel>Account status</InputLabel>
          <Select
            label="Account status"
            value={accountStatus}
            onChange={(e) => {
              const next = e.target.value;
              setAccountStatus(next);
              setAppliedStatus(next);
              setPagination((prev) => ({ ...prev, page: 1 }));
            }}
          >
            <MenuItem value="ACTIVE">Active</MenuItem>
            <MenuItem value="TERMINATED">Terminated</MenuItem>
            <MenuItem value="ALL">All</MenuItem>
          </Select>
        </FormControl>
        <TextField
          label="Search account, name, code, or phone"
          size="small"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') handleFilter(); }}
          sx={{ minWidth: 320 }}
        />
        <Button variant="contained" startIcon={<FilterAltIcon />} onClick={handleFilter}>Filter</Button>
        <Button variant="outlined" startIcon={<ClearIcon />} onClick={handleClear}>Clear</Button>
      </Box>

      {summary && (
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
          <Chip
            label={`${summary.accountStatus === 'ALL' ? 'Active and terminated' : summary.accountStatus === 'TERMINATED' ? 'Terminated' : 'Active'} accounts: ${summary.total}`}
            color="primary"
          />
          <Chip
            label={`Status: ${summary.accountStatus}`}
            color={summary.accountStatus === 'TERMINATED' ? 'warning' : summary.accountStatus === 'ALL' ? 'default' : 'success'}
            variant="outlined"
          />
        </Box>
      )}

      <Box sx={{ flex: 1, overflow: 'hidden', borderRadius: 2, backgroundColor: '#fff' }}>
        <TableContainer component={Paper} sx={{ height: '100%', overflow: 'auto' }}>
          <Table stickyHeader size="small" sx={{ minWidth: 1200 }}>
            <TableHead>
              <TableRow>
                {COLUMNS.map((column) => (
                  <TableCell
                    key={column}
                    sx={{
                      fontWeight: 600,
                      background: 'linear-gradient(90deg, #1e3a8a, #1e40af)',
                      color: '#fff',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {column}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {loading ? (
                [...Array(8)].map((_, i) => (
                  <TableRow key={i}>
                    {COLUMNS.map((column) => (
                      <TableCell key={column}><Skeleton /></TableCell>
                    ))}
                  </TableRow>
                ))
              ) : reports.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={COLUMNS.length} align="center" sx={{ py: 4 }}>
                    No active accounts found.
                  </TableCell>
                </TableRow>
              ) : (
                reports.map((row, index) => (
                  <TableRow key={`${row['Account Number']}-${index}`} hover>
                    {COLUMNS.map((column) => (
                      <TableCell key={column} sx={{ whiteSpace: 'nowrap' }}>
                        {formatCell(column, row[column])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Box>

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
    </Box>
  );
};

export default ActiveAccountsReport;
