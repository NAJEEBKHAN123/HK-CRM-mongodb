// routes/invoiceRoutes.js
const express = require('express');
const router = express.Router();
const { body, query } = require('express-validator');
const invoiceController = require('../controllers/invoiceController');
const { protect } = require('../middleware/auth');
const { hasRole } = require('../middleware/roles');
const { validateRequest } = require('../middleware/validateRequest');

// All invoice routes require authentication
router.use(protect);

// Validation rules
const invoiceValidation = [
  body('clientId').isMongoId().withMessage('ID client invalide'),
  body('companyId').optional().isMongoId().withMessage('ID société invalide'),
  body('montantFacture').isFloat({ min: 0 }).withMessage('Montant facturé invalide'),
  body('devise').isIn(['EUR', 'USD', 'HKD', 'GBP', 'CNY']).withMessage('Devise invalide'),
  body('statutPaiement').isIn(['Payé', 'En attente', 'Partiel']).withMessage('Statut paiement invalide'),
  body('dateFacture').isISO8601().withMessage('Date facture invalide'),
  body('abonnementAnnuel').optional().isBoolean(),
  body('prochaineEcheance').optional().isISO8601().withMessage('Date prochaine échéance invalide')
];

const paymentValidation = [
  body('amount').isFloat({ min: 0.01 }).withMessage('Montant invalide'),
  body('method').isIn(['Bank Transfer', 'Credit Card', 'Cash', 'Other']).withMessage('Méthode de paiement invalide'),
  body('reference').optional().isString(),
  body('date').optional().isISO8601().withMessage('Date paiement invalide')
];

// Routes
router.route('/')
  .get(invoiceController.getInvoices)
  .post(
    hasRole(['admin', 'manager']),
    invoiceValidation,
    validateRequest,
    invoiceController.createInvoice
  );

router.route('/:id')
  .get(invoiceController.getInvoiceById)
  .put(
    hasRole(['admin', 'manager']),
    invoiceValidation,
    validateRequest,
    invoiceController.updateInvoice
  )
  .delete(
    hasRole(['admin']),
    invoiceController.deleteInvoice
  );

// Payment routes
router.post('/:id/payments',
  hasRole(['admin', 'manager']),
  paymentValidation,
  validateRequest,
  invoiceController.addPayment
);

router.get('/:id/payments', invoiceController.getPayments);
router.delete('/:id/payments/:paymentId',
  hasRole(['admin']),
  invoiceController.deletePayment
);

// Status update
router.patch('/:id/status',
  hasRole(['admin', 'manager']),
  body('statutPaiement').isIn(['Payé', 'En attente', 'Partiel']).withMessage('Statut paiement invalide'),
  validateRequest,
  invoiceController.updatePaymentStatus
);

// Get invoices by client
router.get('/client/:clientId', invoiceController.getInvoicesByClient);

// Get invoices by company
router.get('/company/:companyId', invoiceController.getInvoicesByCompany);

// Upcoming and overdue invoices
router.get('/status/upcoming', invoiceController.getUpcomingInvoices);
router.get('/status/overdue', invoiceController.getOverdueInvoices);
router.get('/status/unpaid', invoiceController.getUnpaidInvoices);

// Statistics and reports
router.get('/stats/summary', invoiceController.getInvoiceStats);
router.get('/stats/monthly/:year', invoiceController.getMonthlyStats);
router.get('/stats/by-client', invoiceController.getStatsByClient);

// Export
router.get('/export/csv',
  hasRole(['admin', 'manager']),
  invoiceController.exportInvoices
);

// Search
router.get('/search/advanced', invoiceController.advancedSearch);

// Bulk operations
router.post('/bulk/status',
  hasRole(['admin', 'manager']),
  invoiceController.bulkUpdateStatus
);

module.exports = router;