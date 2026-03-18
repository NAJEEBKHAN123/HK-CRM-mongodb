// routes/companyRoutes.js
const express = require('express');
const router = express.Router();
const { body, query } = require('express-validator');
const companyController = require('../controllers/companyController');
const { protect } = require('../middleware/auth');
const { hasRole } = require('../middleware/roles');
const { validateRequest } = require('../middleware/validateRequest');

// All company routes require authentication
router.use(protect);

// Validation rules
const companyValidation = [
  body('clientId').isMongoId().withMessage('ID client invalide'),
  body('nomSociete').notEmpty().withMessage('Le nom de la société est requis'),
  body('companyNumber').notEmpty().withMessage('Le numéro de société est requis'),
  body('dateIncorporation').isISO8601().withMessage('Date d\'incorporation invalide'),
  body('shareholder').notEmpty().withMessage('L\'actionnaire est requis'),
  body('director').notEmpty().withMessage('Le directeur est requis'),
  body('secretary').notEmpty().withMessage('Le secrétaire est requis'),
  body('registeredAddress').notEmpty().withMessage('L\'adresse enregistrée est requise'),
  body('brExpiryDate').isISO8601().withMessage('Date d\'expiration BR invalide'),
  body('annualReturnDueDate').isISO8601().withMessage('Date d\'échéance rapport annuel invalide'),
  body('statut').isIn(['Active', 'Pending', 'Closed']).withMessage('Statut invalide')
];

const kycValidation = [
  body('kyc.nom').optional().isString(),
  body('kyc.prenom').optional().isString(),
  body('kyc.nationalite').optional().isString(),
  body('kyc.passportNo').optional().isString(),
  body('kyc.emailPerso').optional().isEmail().withMessage('Email personnel invalide'),
  body('kyc.telephonePerso').optional().isString(),
  body('kyc.adressePersonelle').optional().isString(),
  body('kyc.businessName').optional().isString(),
  body('kyc.emailPro').optional().isEmail().withMessage('Email professionnel invalide'),
  body('kyc.businessPhone').optional().isString(),
  body('kyc.website').optional().isURL().withMessage('URL invalide'),
  body('kyc.directors').optional().isArray(),
  body('kyc.shareholders').optional().isArray(),
  body('kyc.compteBancaire').optional().isBoolean(),
  body('kyc.besoinCompteBancaire').optional().isBoolean()
];

// Routes
router.route('/')
  .get(companyController.getCompanies)
  .post(
    hasRole(['admin', 'manager']),
    companyValidation,
    validateRequest,
    companyController.createCompany
  );

router.route('/:id')
  .get(companyController.getCompanyById)
  .put(
    hasRole(['admin', 'manager']),
    companyValidation,
    validateRequest,
    companyController.updateCompany
  )
  .delete(
    hasRole(['admin']),
    companyController.deleteCompany
  );

// KYC routes
router.patch('/:id/kyc',
  hasRole(['admin', 'manager']),
  kycValidation,
  validateRequest,
  companyController.updateKYC
);

router.get('/:id/kyc', companyController.getKYC);

// Document management for companies
router.post('/:id/documents',
  hasRole(['admin', 'manager']),
  companyController.uploadDocument
);

router.get('/:id/documents', companyController.getDocuments);
router.delete('/:id/documents/:docId', hasRole(['admin']), companyController.deleteDocument);

// Status update
router.patch('/:id/status',
  hasRole(['admin', 'manager']),
  body('statut').isIn(['Active', 'Pending', 'Closed']).withMessage('Statut invalide'),
  validateRequest,
  companyController.updateCompanyStatus
);

// Get companies by client
router.get('/client/:clientId', companyController.getCompaniesByClient);

// Expiry and renewal routes - FIXED!
router.get('/expiring/br', companyController.getCompaniesWithBRExpiring);
router.get('/expiring/annual-return', companyController.getCompaniesWithAnnualReturnDue);
router.get('/stats/expiry-summary', companyController.getExpirySummary);

// Search
router.get('/search/advanced', companyController.advancedSearch);

// Export
router.get('/export/csv',
  hasRole(['admin', 'manager']),
  companyController.exportCompanies
);

module.exports = router;