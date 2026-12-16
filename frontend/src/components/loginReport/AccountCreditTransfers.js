import React, { useEffect, useState } from 'react';
import {
    Box,
    Button,
    Pagination,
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
    useMediaQuery,
} from '@mui/material';
import { GetApp } from '@mui/icons-material';
import FilterAltIcon from '@mui/icons-material/FilterAlt';
import ClearIcon from '@mui/icons-material/Clear';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { getApiBaseUrl, getAuthHeaders } from '../../utils/auth';

const tableHeaders = [
    'Date',
    'Time',
    'Executed User mail',
    'From Account',
    'To Account',
    'Balance Transferred',
    'Remark/Note',
];

const AccountCreditTransfers = () => {
    const [reports, setReports] = useState([]);
    const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 });
    const [loading, setLoading] = useState(false);
    const [isDownloading, setIsDownloading] = useState(false);
    const [startDate, setStartDate] = useState(null);
    const [endDate, setEndDate] = useState(null);
    const [search, setSearch] = useState('');
    const [applied, setApplied] = useState(null);
    const [error, setError] = useState('');
    const isSmallScreen = useMediaQuery('(max-width:600px)');
    const API_URL = getApiBaseUrl();

    const formatDateParam = (date) => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    useEffect(() => {
        if (!applied) return undefined;
        let cancelled = false;
        const load = async () => {
            setLoading(true);
            setError('');
            try {
                const params = new URLSearchParams({
                    page: String(pagination.page),
                    limit: String(pagination.limit),
                    startDate: applied.startDate,
                    endDate: applied.endDate,
                });
                if (applied.search) params.set('search', applied.search);
                const response = await fetch(`${API_URL}/account-credit-transfers?${params}`, { headers: getAuthHeaders() });
                const body = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(body.message || 'Failed to fetch transfers');
                if (cancelled) return;
                setReports(body.data || []);
                setPagination((prev) => body.pagination || { ...prev, total: 0, totalPages: 0 });
            } catch (err) {
                if (!cancelled) {
                    setReports([]);
                    setError(err.message);
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [API_URL, applied, pagination.page, pagination.limit]);

    const handleFilter = () => {
        if (!startDate || !endDate) {
            setError('Select both a start date and an end date.');
            return;
        }
        if (startDate > endDate) {
            setError('Start date cannot be after end date.');
            return;
        }
        setApplied({
            startDate: formatDateParam(startDate),
            endDate: formatDateParam(endDate),
            search: search.trim(),
        });
        setPagination((prev) => ({ ...prev, page: 1 }));
    };

    const handleClearFilter = () => {
        setStartDate(null);
        setEndDate(null);
        setSearch('');
        setApplied(null);
        setReports([]);
        setError('');
        setPagination((prev) => ({ ...prev, page: 1, total: 0, totalPages: 0 }));
    };

    const handleDownloadCSV = async () => {
        if (!applied) return;
        setIsDownloading(true);
        try {
            const params = new URLSearchParams({
                format: 'csv',
                startDate: applied.startDate,
                endDate: applied.endDate,
            });
            if (applied.search) params.set('search', applied.search);
            const response = await fetch(`${API_URL}/account-credit-transfers?${params}`, { headers: getAuthHeaders() });
            if (!response.ok) throw new Error('Export failed');
            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', 'account-credit-transfers.csv');
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch (err) {
            setError(err.message);
        } finally {
            setIsDownloading(false);
        }
    };

    return (
        <Box sx={{ p: 3, display: 'flex', flexDirection: 'column', height: 'calc(100vh - 37px)', overflow: 'hidden', background: '#f9fafb' }}>
            <Typography variant="h5" sx={{ fontWeight: 600, color: '#1e3a8a', mb: 2 }}>Account Credit Transfers</Typography>
            <LocalizationProvider dateAdapter={AdapterDateFns}>
                <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center', mb: 2, p: 2, backgroundColor: '#fff', borderRadius: 2, boxShadow: '0 2px 10px rgba(0,0,0,0.05)' }}>
                    <DatePicker label="Start Date" value={startDate} onChange={setStartDate} slotProps={{ textField: { InputLabelProps: { shrink: true }, sx: { width: isSmallScreen ? '100%' : 180 } } }} />
                    <DatePicker label="End Date" value={endDate} onChange={setEndDate} slotProps={{ textField: { InputLabelProps: { shrink: true }, sx: { width: isSmallScreen ? '100%' : 180 } } }} />
                    <TextField label="Account, user, or note" value={search} onChange={(event) => setSearch(event.target.value)} sx={{ width: isSmallScreen ? '100%' : 240 }} />
                    <Button variant="contained" startIcon={<FilterAltIcon />} onClick={handleFilter} sx={{ textTransform: 'none', backgroundColor: '#3b82f6' }}>Filter</Button>
                    <Button variant="outlined" startIcon={<ClearIcon />} onClick={handleClearFilter} sx={{ textTransform: 'none' }}>Clear</Button>
                    <Button variant="contained" startIcon={<GetApp />} disabled={!applied || isDownloading} onClick={handleDownloadCSV} sx={{ textTransform: 'none' }}>
                        {isDownloading ? 'Downloading...' : 'Download'}
                    </Button>
                </Box>
            </LocalizationProvider>
            {error && <Typography color="error" sx={{ mb: 1 }}>{error}</Typography>}
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {applied ? `${pagination.total} posted transfer(s). Times are Maldives time. The user is taken from the CRM event, because the transfer screen does not show it.` : 'Choose a date range. The user who posted the transfer is included.'}
            </Typography>
            <TableContainer component={Paper} sx={{ flex: 1, overflow: 'auto' }}>
                <Table stickyHeader size="small">
                    <TableHead>
                        <TableRow>
                            {tableHeaders.map((header) => (
                                <TableCell key={header} sx={{ fontWeight: 600, backgroundColor: '#f3f4f6', whiteSpace: 'nowrap' }}>{header}</TableCell>
                            ))}
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {loading && Array.from({ length: 6 }).map((_, index) => (
                            <TableRow key={index}>
                                {tableHeaders.map((header) => <TableCell key={header}><Skeleton /></TableCell>)}
                            </TableRow>
                        ))}
                        {!loading && reports.map((row, index) => (
                            <TableRow key={`${row['From Account']}-${row.Date}-${row.Time}-${index}`}>
                                {tableHeaders.map((header) => (
                                    <TableCell key={header} sx={{ whiteSpace: header === 'Remark/Note' ? 'pre-wrap' : 'nowrap', maxWidth: header === 'Remark/Note' ? 360 : undefined }}>
                                        {row[header]}
                                    </TableCell>
                                ))}
                            </TableRow>
                        ))}
                        {!loading && applied && reports.length === 0 && (
                            <TableRow><TableCell colSpan={tableHeaders.length}>No transfers in this range.</TableCell></TableRow>
                        )}
                    </TableBody>
                </Table>
            </TableContainer>
            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
                <Pagination count={pagination.totalPages || 1} page={pagination.page} onChange={(_, value) => setPagination((prev) => ({ ...prev, page: value }))} />
            </Box>
        </Box>
    );
};

export default AccountCreditTransfers;
