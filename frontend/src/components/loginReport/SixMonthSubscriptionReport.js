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
  Paper,
  Select,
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
import RefreshIcon from '@mui/icons-material/Refresh';
import { getApiBaseUrl, getAuthHeaders } from '../../utils/auth';

const CATEGORY_NO_SUBSCRIPTION = 'NO_SUBSCRIPTION';
const CATEGORY_NOT_EFFECTIVE = 'NOT_EFFECTIVE_6_MONTHS';
const CATEGORY_FIFA_ONLY = 'FIFA_ONLY';

const COLUMNS = [
  'Category', 'Account Number', 'Name', 'Customer Code', 'Phone', 'Account Status',
  'Account Balance', 'Effective In Past 6 Months', 'Last Active Date', 'Last Package',
  'Packages', 'Atoll', 'Island',
];

const SixMonthSubscriptionReport = () => {
  const [reports, setReports] = useState([]);
  const [summary, setSummary] = useState(null);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, totalItems: 0, totalPages: 0 });
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedBalance, setSelectedBalance] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [appliedFilters, setAppliedFilters] = useState(null);
  const [loading, setLoading] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState('');
  const isFetchingRef = useRef(false);

  const API_URL = getApiBaseUrl();

  const buildQuery = useCallback((filters, page, limit, format) => {
    let url = `${API_URL}/sales-reports/six-month-subscription?page=${page}&limit=${limit}&format=${format}`;
    if (filters.category) url += `&category=${encodeURIComponent(filters.category)}`;
    if (filters.balance) url += `&balance=${encodeURIComponent(filters.balance)}`;
    if (filters.search) url += `&search=${encodeURIComponent(filters.search)}`;
    if (filters.refresh) url += '&refresh=true';
    return url;
  }, [API_URL]);

  const fetchReports = useCallback(async (filters, page, limit) => {
    if (!filters || isFetchingRef.current) return;
    isFetchingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(buildQuery(filters, page, limit, 'json'), {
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
      setError(err.message);
    } finally {
      setLoading(false);
      isFetchingRef.current = false;
    }
  }, [buildQuery]);

  useEffect(() => {
    if (!appliedFilters) return;
    fetchReports(appliedFilters, pagination.page, pagination.limit);
  }, [appliedFilters, pagination.page, pagination.limit, fetchReports]);

  const applyFilters = (refresh = false) => {
    setAppliedFilters({ category: selectedCategory, balance: selectedBalance, search: searchTerm.trim(), refresh });
    setPagination((prev) => ({ ...prev, page: 1 }));
  };

  const handleClearFilter = () => {
    setSelectedCategory('');
    setSelectedBalance('');
    setSearchTerm('');
    setAppliedFilters(null);
    setReports([]);
    setSummary(null);
    setError('');
    setPagination({ page: 1, limit: 20, totalItems: 0, totalPages: 0 });
  };

  const handleDownload = async () => {
    if (!appliedFilters) return;
    setIsDownloading(true);
    setError('');
    try {
      const response = await fetch(buildQuery({ ...appliedFilters, refresh: false }, 1, 20, 'csv'), {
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
      link.download = 'six-month-and-fifa-report.csv';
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
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="h5" sx={{ fontWeight: 600, color: '#1e3a8a' }}>
          Six Month & FIFA Report
        </Typography>
        <Button
          variant="contained"
          startIcon={<GetApp />}
          disabled={isDownloading || !appliedFilters || loading}
          onClick={handleDownload}
          sx={{ backgroundColor: '#22c55e', '&:hover': { backgroundColor: '#16a34a' } }}
        >
          {isDownloading ? 'Exporting...' : 'Download CSV'}
        </Button>
      </Box>

      <Alert severity="info" sx={{ mb: 2 }}>
        Active accounts only. No subscription means there is no real package.
        Not effective means every package ended before the last six months.
        FIFA only means the account never took any package other than FIFA.
        The first load can take about two minutes; results are then cached for 10 minutes.
      </Alert>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center', mb: 2, p: 2, backgroundColor: '#fff', borderRadius: 2, boxShadow: '0 2px 10px rgba(0, 0, 0, 0.05)' }}>
        <FormControl size="small" sx={{ minWidth: 320 }}>
          <InputLabel>Category</InputLabel>
          <Select label="Category" value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value)}>
            <MenuItem value="">All categories</MenuItem>
            <MenuItem value={CATEGORY_NO_SUBSCRIPTION}>No subscription</MenuItem>
            <MenuItem value={CATEGORY_NOT_EFFECTIVE}>Not effective for past 6 months</MenuItem>
            <MenuItem value={CATEGORY_FIFA_ONLY}>FIFA only</MenuItem>
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ minWidth: 220 }}>
          <InputLabel>Account balance</InputLabel>
          <Select label="Account balance" value={selectedBalance} onChange={(e) => setSelectedBalance(e.target.value)}>
            <MenuItem value="">All balances</MenuItem>
            <MenuItem value="has_balance">Has a balance</MenuItem>
            <MenuItem value="credit">Credit balance</MenuItem>
            <MenuItem value="due">Amount due</MenuItem>
            <MenuItem value="zero">Zero balance</MenuItem>
          </Select>
        </FormControl>
        <TextField
          label="Search (optional)"
          size="small"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') applyFilters(); }}
        />
        <Button variant="contained" startIcon={<FilterAltIcon />} onClick={() => applyFilters()} disabled={loading}>Filter</Button>
        <Button variant="outlined" startIcon={<ClearIcon />} onClick={handleClearFilter} disabled={loading}>Clear</Button>
        <Button variant="text" startIcon={<RefreshIcon />} onClick={() => applyFilters(true)} disabled={loading || !appliedFilters}>
          Refresh data
        </Button>
        {summary && !loading && (
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <Chip size="small" label={`${summary.windowStart} to ${summary.windowEnd}`} variant="outlined" />
            <Chip size="small" label={`No subscription: ${summary[CATEGORY_NO_SUBSCRIPTION].toLocaleString()}`} />
            <Chip size="small" label={`Not effective: ${summary[CATEGORY_NOT_EFFECTIVE].toLocaleString()}`} />
            <Chip size="small" label={`FIFA only: ${summary[CATEGORY_FIFA_ONLY].toLocaleString()}`} />
            <Chip size="small" color="primary" label={`Has balance: ${summary.withBalance.toLocaleString()}`} />
            <Chip size="small" label={`Credit: ${summary.withCredit.toLocaleString()}`} />
            <Chip size="small" label={`Amount due: ${summary.withAmountDue.toLocaleString()}`} />
            <Chip size="small" variant="outlined" label={`Showing ${pagination.totalItems.toLocaleString()}`} />
          </Box>
        )}
      </Box>

      <Box sx={{ flex: 1, overflow: 'hidden', borderRadius: 2, backgroundColor: '#fff', boxShadow: '0 4px 20px rgba(0, 0, 0, 0.05)' }}>
        <TableContainer component={Paper} sx={{ height: '100%', overflow: 'auto' }}>
          <Table stickyHeader size="small" sx={{ minWidth: 1800 }}>
            <TableHead>
              <TableRow>
                {COLUMNS.map((column) => (
                  <TableCell key={column} sx={{ fontWeight: 600, background: 'linear-gradient(90deg, #1e3a8a, #1e40af)', color: '#fff', whiteSpace: 'nowrap' }}>
                    {column}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {!appliedFilters ? (
                <TableRow><TableCell colSpan={COLUMNS.length} align="center" sx={{ py: 4, color: '#64748b' }}>Choose a category and click Filter to load data.</TableCell></TableRow>
              ) : loading ? (
                [...Array(10)].map((_, i) => (
                  <TableRow key={i}>{COLUMNS.map((c) => <TableCell key={c}><Skeleton /></TableCell>)}</TableRow>
                ))
              ) : reports.length === 0 ? (
                <TableRow><TableCell colSpan={COLUMNS.length} align="center" sx={{ py: 4, color: '#64748b' }}>No records found.</TableCell></TableRow>
              ) : (
                reports.map((row, index) => (
                  <TableRow key={`${row['Customer Code']}-${index}`} hover>
                    {COLUMNS.map((column) => (
                      <TableCell key={column} sx={{ whiteSpace: 'nowrap', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis' }} title={row[column] != null ? String(row[column]) : ''}>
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

      {appliedFilters && (
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2 }}>
          <Pagination
            count={pagination.totalPages || 1}
            page={pagination.page}
            onChange={(_, value) => {
              setAppliedFilters((prev) => (prev?.refresh ? { ...prev, refresh: false } : prev));
              setPagination((prev) => ({ ...prev, page: value }));
            }}
            color="primary"
            showFirstButton
            showLastButton
          />
        </Box>
      )}
    </Box>
  );
};

export default SixMonthSubscriptionReport;
