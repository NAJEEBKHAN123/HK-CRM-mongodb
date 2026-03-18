// routes/dashboardRoutes.js
const express = require('express');
const router = express.Router();
const dashboardController = require('../controllers/dashboardController');
const { protect } = require('../middleware/auth');

// All dashboard routes require authentication
router.use(protect);

// Main dashboard overview (Section 7 requirements)
router.get('/overview', dashboardController.getOverview);

// Client statistics
router.get('/clients/stats', dashboardController.getClientStats);
router.get('/clients/timeline', dashboardController.getClientTimeline);
router.get('/clients/by-status', dashboardController.getClientsByStatus);
router.get('/clients/by-source', dashboardController.getClientsBySource);
router.get('/clients/by-type', dashboardController.getClientsByType);
router.get('/clients/recent', dashboardController.getRecentClients);

// Company statistics
router.get('/companies/stats', dashboardController.getCompanyStats);
router.get('/companies/expiring', dashboardController.getExpiringCompanies);
router.get('/companies/by-status', dashboardController.getCompaniesByStatus);
router.get('/companies/recent', dashboardController.getRecentCompanies);

// Document statistics
router.get('/documents/stats', dashboardController.getDocumentStats);
router.get('/documents/recent', dashboardController.getRecentDocuments);
router.get('/documents/expiring', dashboardController.getExpiringDocuments);

// Invoice statistics (Section 7 - Payments pending)
router.get('/invoices/stats', dashboardController.getInvoiceStats);
router.get('/invoices/pending', dashboardController.getPendingInvoices);
router.get('/invoices/recent', dashboardController.getRecentInvoices);
router.get('/invoices/monthly', dashboardController.getMonthlyInvoiceStats);

// Reminder statistics (Section 7 - Upcoming renewals)
router.get('/reminders/stats', dashboardController.getReminderStats);
router.get('/reminders/upcoming', dashboardController.getUpcomingReminders);
router.get('/reminders/overdue', dashboardController.getOverdueReminders);

// Activity log (Section 7 - Recent activity log)
router.get('/activity/recent', dashboardController.getRecentActivity);

// Performance metrics
router.get('/performance', dashboardController.getPerformanceMetrics);

// Export dashboard data
router.get('/export/summary', dashboardController.exportDashboardSummary);

module.exports = router;