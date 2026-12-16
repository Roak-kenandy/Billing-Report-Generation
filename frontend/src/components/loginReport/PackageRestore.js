import { useState, useRef, useEffect } from 'react';
import {
  Button,
  Typography,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Box,
  Chip,
  Alert,
  LinearProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  TextField,
} from '@mui/material';
import { UploadFile, GetApp } from '@mui/icons-material';
import { toast } from 'react-toastify';
import {
  previewPackageRestore,
  startPackageRestore,
  getPackageRestoreJob,
  downloadPackageRestoreCsv,
} from '../../service/apiService';

const CONFIRM_WORD = 'RESTORE';

const STATUS_META = {
  ready: { label: 'Ready', color: 'success' },
  already_handled: { label: 'Already on a paid package', color: 'default' },
  already_restored: { label: 'Already restored', color: 'default' },
  not_found: { label: 'Not found', color: 'error' },
  no_original_package: { label: 'No original package', color: 'error' },
  account_not_active: { label: 'Account not active', color: 'warning' },
  same_as_10_day: { label: '10-day package kept', color: 'info' },
};

const OUTCOME_COLOR = { restored: 'success', skipped: 'warning', failed: 'error' };

const getErrorMessage = (error, fallback) => error.response?.data?.message || error.message || fallback;
const headerCellSx = { fontWeight: 600, backgroundColor: '#f3f4f6', whiteSpace: 'nowrap' };
const money = (value) => (value === null || value === undefined || value === '' ? '-' : Number(value).toFixed(2));

const PackageRestore = () => {
  const fileInputRef = useRef(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [preview, setPreview] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [isStarting, setIsStarting] = useState(false);
  const [job, setJob] = useState(null);

  const jobId = job?.id;
  const jobActive = job?.status === 'running';

  useEffect(() => {
    if (!jobId || !jobActive) return undefined;
    const timer = setInterval(async () => {
      try {
        const latest = await getPackageRestoreJob(jobId);
        setJob(latest);
        if (latest.status !== 'running') {
          toast.info(`Restore ${latest.status}: ${latest.restored} restored, ${latest.skipped} skipped, ${latest.failed} failed`);
        }
      } catch (error) {
        console.error('Failed to poll restore job:', error);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [jobId, jobActive]);

  const handleFileSelected = async () => {
    const file = fileInputRef.current?.files?.[0];
    if (!file) return;
    setIsPreviewing(true);
    setPreview(null);
    setJob(null);
    try {
      const result = await previewPackageRestore(file);
      setPreview(result);
      toast.success(`Preview ready: ${result.summary.ready} customer(s) can be restored`);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Failed to generate preview'));
    } finally {
      setIsPreviewing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleStart = async () => {
    setIsStarting(true);
    try {
      const started = await startPackageRestore(preview.preview_id);
      setJob(started);
      setPreview(null);
      setConfirmOpen(false);
      setConfirmText('');
      toast.success(`Restore started for ${started.total} customer(s)`);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Failed to start restore'));
    } finally {
      setIsStarting(false);
    }
  };

  const download = async (path, fileName) => {
    try {
      await downloadPackageRestoreCsv(path, fileName);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Download failed'));
    }
  };

  const summary = preview?.summary;
  const progress = job && job.total ? Math.round((job.processed / job.total) * 100) : 0;

  return (
    <Box sx={{ p: 3, height: 'calc(100vh - 37px)', overflow: 'auto', background: '#f9fafb' }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', alignItems: 'center', mb: 3, p: 2, backgroundColor: '#fff', borderRadius: 2, boxShadow: '0 4px 20px rgba(0,0,0,0.05)' }}>
        <Box sx={{ maxWidth: 860 }}>
          <Typography variant="h5" sx={{ fontWeight: 600, color: '#1e3a8a' }}>Restore Original Packages</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Upload the affected-customer sheet. The original package is added as a normal 30-day package.
            The free 10-day package is left active. Customers who already have a paid package are left unchanged.
            Nothing runs until you confirm.
          </Typography>
        </Box>
        <input type="file" accept=".xlsx,.xls,.csv" ref={fileInputRef} style={{ display: 'none' }} onChange={handleFileSelected} />
        <Button variant="contained" startIcon={<UploadFile />} disabled={isPreviewing || jobActive} onClick={() => fileInputRef.current?.click()}>
          {isPreviewing ? 'Checking...' : 'Upload sheet'}
        </Button>
      </Box>

      {isPreviewing && <LinearProgress sx={{ mb: 2 }} />}

      {summary && (
        <Box sx={{ mb: 2 }}>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 1 }}>
            <Chip label={`Customers ${summary.total_customers}`} />
            <Chip color="success" label={`Ready ${summary.ready}`} />
            <Chip label={`Already paid ${summary.already_handled}`} />
            <Chip label={`Charge ${money(summary.charge_total)}`} />
          </Box>
          <Alert severity="info" sx={{ mb: 2 }}>
            A ready row posts the 30-day price onto the account. Existing credit is used first. Where the sheet Last Package
            column does not match the cancelled package, the cancelled package is the one that will be restored.
          </Alert>
          <Button variant="outlined" startIcon={<GetApp />} sx={{ mr: 1 }} onClick={() => download(`preview/${preview.preview_id}/csv`, 'package-restore-preview.csv')}>
            Download preview
          </Button>
          <Button variant="contained" color="warning" disabled={!summary.ready || jobActive} onClick={() => setConfirmOpen(true)}>
            Restore {summary.ready} customer(s)
          </Button>
        </Box>
      )}

      {preview && (
        <TableContainer sx={{ background: '#fff', borderRadius: 2, mb: 3 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                {['Account', 'Name', 'Code', 'Balance', '10-day package', 'Ends', 'Restore', 'Charge', 'Sheet last package', 'Status'].map((label) => (
                  <TableCell key={label} sx={headerCellSx}>{label}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {preview.rows.map((row) => {
                const meta = STATUS_META[row.status] || { label: row.status, color: 'default' };
                return (
                  <TableRow key={`${row.contact_code}-${row.account_number}`}>
                    <TableCell>{row.account_number}</TableCell>
                    <TableCell>{row.name}</TableCell>
                    <TableCell>{row.contact_code}</TableCell>
                    <TableCell>{money(row.balance)}</TableCell>
                    <TableCell>{row.extension_product || '-'}</TableCell>
                    <TableCell>{row.extension_ends || '-'}</TableCell>
                    <TableCell>{(row.restore_packages || []).map((item) => item.name).join(', ') || '-'}</TableCell>
                    <TableCell>{money(row.charge)}</TableCell>
                    <TableCell>{row.sheet_last_package || '-'}</TableCell>
                    <TableCell><Chip size="small" color={meta.color} label={meta.label} title={row.message} /></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {job && (
        <Box sx={{ background: '#fff', borderRadius: 2, p: 2 }}>
          <Typography variant="h6">Restore {job.status}</Typography>
          <LinearProgress variant="determinate" value={progress} sx={{ my: 1 }} />
          <Typography variant="body2" sx={{ mb: 1 }}>{job.processed} / {job.total} — restored {job.restored}, skipped {job.skipped}, failed {job.failed}</Typography>
          <Button variant="outlined" startIcon={<GetApp />} disabled={job.status === 'running'} onClick={() => download(`jobs/${job.id}/results.csv`, 'package-restore-results.csv')}>
            Download results
          </Button>
          <Table size="small" sx={{ mt: 2 }}>
            <TableHead>
              <TableRow>
                {['Account', 'Name', 'Outcome', 'Restored', '10-day package', 'Detail'].map((label) => (
                  <TableCell key={label} sx={headerCellSx}>{label}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {(job.results || []).map((row) => (
                <TableRow key={row.contact_code}>
                  <TableCell>{row.account_number}</TableCell>
                  <TableCell>{row.name}</TableCell>
                  <TableCell><Chip size="small" color={OUTCOME_COLOR[row.outcome] || 'default'} label={row.outcome} /></TableCell>
                  <TableCell>{(row.restored || []).join(', ')}</TableCell>
                  <TableCell>Kept</TableCell>
                  <TableCell>{row.message}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)}>
        <DialogTitle>Restore the original packages?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            This adds the 30-day package for {summary?.ready || 0} customer(s) and leaves the free 10-day package active.
            The charge shown in the preview will be posted. Type {CONFIRM_WORD} to continue.
          </DialogContentText>
          <TextField autoFocus fullWidth margin="dense" value={confirmText} onChange={(event) => setConfirmText(event.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)}>Cancel</Button>
          <Button variant="contained" color="warning" disabled={confirmText !== CONFIRM_WORD || isStarting} onClick={handleStart}>
            {isStarting ? 'Starting...' : 'Restore'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default PackageRestore;
