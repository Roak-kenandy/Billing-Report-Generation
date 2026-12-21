const express = require('express');
const multer = require('multer');
const path = require("path");
const billingReportController = require('../controllers/billingReportsController');
const loginReportController = require('../controllers/loginReportController');
const rbacController = require('../controllers/rbacController');
const bulkUploadController = require('../controllers/bulkUploadController');
const { authenticateToken } = require('../middleware/authMiddleware');

const router = express.Router();

const upload = multer({ dest: 'uploads/' });

// ----- Public auth routes (no JWT required) -----
router.post('/registerUser', loginReportController.registerUser);
router.post('/login', loginReportController.loginUser);
router.post('/forgot-password', loginReportController.forgotPassword);
router.post('/reset-password', loginReportController.resetPassword);

// ----- All routes below require valid JWT -----
router.use(authenticateToken);

router.get('/getReports', billingReportController.getReports);

router.get('/getAllReports', billingReportController.exportCSV);

router.get('/customerDealers', billingReportController.exportCustomerCSVorJSON);

router.get('/customerReports', billingReportController.exportContactProfiles);

router.get('/customerNewReports', billingReportController.exportMigrationReports);

router.get('/vipCustomerReports', billingReportController.exportVipContactProfiles);

router.get('/hdcCustomerReports', billingReportController.exportHdcContactProfiles);

router.get('/invoiceReports', billingReportController.exportContactProfilesWithInvoiceController);

router.get('/hdcReports', billingReportController.exportContactProfilesWithHdc);

router.get('/crm-reports/organization-devices', billingReportController.exportOrganizationDeviceReport);

router.get('/sales-reports/contact-tags', billingReportController.listContactTags);

router.get('/sales-reports/active-subscriptions', billingReportController.exportActiveSubscriptionReport);

router.get('/sales-reports/disconnected', billingReportController.exportDisconnectedReport);

router.get('/sales-reports/new-connections', billingReportController.exportNewConnectionReport);

router.get('/sales-reports/subscription-state', billingReportController.exportSubscriptionStateReport);

router.get('/sales-reports/inactive-customer-groups', billingReportController.exportInactiveCustomerGroupsReport);

router.get('/sales-reports/six-month-subscription', billingReportController.exportSixMonthSubscriptionReport);

router.get('/sales-reports/ott-tag', billingReportController.exportOttTagReport);

router.get('/sales-reports/dhiraagu-invoices', billingReportController.exportDhiraaguInvoiceReport);

router.get('/finance-reports/disconnected', billingReportController.exportFinanceDisconnectedReport);
router.get('/finance-reports/future-disconnection', billingReportController.exportFinanceFutureDisconnectionReport);
router.get('/finance-reports/active-customers', billingReportController.exportFinanceActiveCustomerReport);

router.get('/sales-reports/active-accounts', billingReportController.exportActiveAccountsReport);

router.get("/hdcReportsClient", billingReportController.exportContactProfilesWithHdcClient);

router.get("/hdcConsolidatedInvoice", billingReportController.exportConsolidatedContactProfilesWithHdcClient);

router.get('/customerDisconnectedDealers', billingReportController.exportCustomerReportsNotEffective);

router.get('/customerDealerWiseCollection', billingReportController.exportCustomerDealerWiseCollection);

router.get('/customerWiseCollection', billingReportController.exportCustomerCollection);

router.get('/getCollectionReports', billingReportController.exportCollectionReports);

router.get('/getAtolls', billingReportController.getAtollsData);

router.get('/metrics', billingReportController.getMetrics);
router.get('/subscriptionMetrics', billingReportController.getSubscriptionMetrics);

router.get('/package-distribution', billingReportController.getPackageDistribution);

router.get('/areas', billingReportController.getAreaStats);

router.get('/getAllDealerReports', billingReportController.exportDealerReports);

router.get('/getDealerReports', billingReportController.getDealerReports);

router.get('/getGraphData', billingReportController.getGraphData);

router.get('/getQueueData', billingReportController.getQueueData);

router.get('/getServicerequestReports', billingReportController.serviceRequestReports);

router.get('/getManualJournalReports', billingReportController.exportManualJournalReports);

router.get('/account-credit-transfers', billingReportController.exportAccountTransferReport);

router.get('/getDealerNames', billingReportController.getDealerNames);


//Rbac Routes
router.get('/users', rbacController.getUsers);
router.get('/users/:id', rbacController.getUser);
router.post('/users', rbacController.createUser);
router.put('/users/:id/roles', rbacController.updateRoles);
router.put('/users/:id/permissions', rbacController.updatePermissions);
router.delete('/users/:id', rbacController.deleteUser);

//Bulk Upload Routes
router.post('/upload-contacts', upload.single('file'), bulkUploadController.uploadContacts);

router.post('/upload-services', upload.single('file'), bulkUploadController.uploadServiceBulk);

router.post('/upload-address', upload.single('file'), bulkUploadController.uploadAddress);

router.post('/upload-dealer-contacts', upload.single('file'), bulkUploadController.uploadDealerContacts);

router.post('/create-bulk', bulkUploadController.createBulkOperation);

router.get('/get-bulk', bulkUploadController.getAllBulkOperations);

router.get('/crm-dealers', bulkUploadController.getCrmDealerReports);

const memoryUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

router.post('/bulk-account-termination/preview', memoryUpload.single('file'), bulkUploadController.previewBulkAccountTermination);
router.get('/bulk-account-termination/preview/:previewId/csv', bulkUploadController.downloadBulkAccountTerminationPreview);
router.get('/bulk-account-termination/jobs', bulkUploadController.listBulkAccountTerminationJobs);
router.post('/bulk-account-termination/jobs', bulkUploadController.startBulkAccountTermination);
router.get('/bulk-account-termination/jobs/:jobId', bulkUploadController.getBulkAccountTerminationJob);
router.post('/bulk-account-termination/jobs/:jobId/stop', bulkUploadController.stopBulkAccountTerminationJob);
router.get('/bulk-account-termination/jobs/:jobId/results.csv', bulkUploadController.downloadBulkAccountTerminationResults);

router.post('/package-restore/preview', memoryUpload.single('file'), bulkUploadController.previewPackageRestore);
router.get('/package-restore/preview/:previewId/csv', bulkUploadController.downloadPackageRestorePreview);
router.post('/package-restore/jobs', bulkUploadController.startPackageRestore);
router.get('/package-restore/jobs/:jobId', bulkUploadController.getPackageRestoreJob);
router.get('/package-restore/jobs/:jobId/results.csv', bulkUploadController.downloadPackageRestoreResults);

//MTV Registered Customer
router.get('/mtv/registered', billingReportController.mtvRegisteredCustomer);

router.get('/mtv/registered/count', billingReportController.getReferralCountReport);

router.get('/devices/names', billingReportController.getDeviceNames);

router.get('/vip/tags', billingReportController.getVipTags);

router.post('/bulkService', bulkUploadController.updateAddress);

router.post('/bulkAddress', bulkUploadController.updateContactAddress);

router.get('/dealerInformation', billingReportController.exportDealerCSVorJSON);

router.get('/serviceStartDates', billingReportController.exportServiceStartDates);

router.get('/registrationInformation', billingReportController.exportRegistrationCSVorJSON);

router.get('/registrationFinance', billingReportController.exportRegistrationFinance);

router.get('/contactOrderInformation', billingReportController.exportContactOrderCSVorJSON);

router.get('/orderInvoiceInformation', billingReportController.exportOrderInvoiceCSVorJSON);




// router.get('/fetchFutureReports', billingReportController.fetchFutureReports);

module.exports = router;