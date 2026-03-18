// routes/clientRoutes.js
const express = require('express');
const router = express.Router();
const { body, query } = require('express-validator');
const clientController = require('../controllers/clientController');
const { protect } = require('../middleware/auth');
const { hasRole } = require('../middleware/roles');
const { validateRequest } = require('../middleware/validateRequest');

// All client routes require authentication
router.use(protect);

// Validation rules
const clientValidation = [
  body('type').isIn(['particulier', 'societe', 'ecommerce']).withMessage('Type de client invalide'),
  body('nomContact').notEmpty().withMessage('Le nom de contact est requis'),
  body('prenomContact').notEmpty().withMessage('Le prénom de contact est requis'),
  body('email').isEmail().withMessage('Email invalide'),
  body('telephone').notEmpty().withMessage('Le téléphone est requis'),
  body('pays').notEmpty().withMessage('Le pays est requis'),
  body('source').isIn(['SEO', 'Ads', 'Referral', 'Direct', 'Other']).withMessage('Source invalide'),
  body('dejaSocieteHK').optional().isBoolean()
];

const statusValidation = [
  body('statut').isIn([
    'Nouveau lead',
    'Contacter',
    'Intéressé',
    'En attente documents',
    'Paiement reçu',
    'Société créée',
    'Dossier clos',
    'Renouvellement à venir'
  ]).withMessage('Statut invalide'),
  body('notes').optional().isString()
];

// Routes with role-based access
router.route('/')
  .get(clientController.getClients)
  .post(
    hasRole(['admin', 'manager']), // Only admin and manager can create
    clientValidation,
    validateRequest,
    clientController.createClient
  );

router.route('/:id')
  .get(clientController.getClientById)
  .put(
    hasRole(['admin', 'manager']),
    clientValidation,
    validateRequest,
    clientController.updateClient
  )
  .delete(
    hasRole(['admin']), // Only admin can delete
    clientController.deleteClient
  );

// Status update route (assistants can update status)
router.patch('/:id/status',
  hasRole(['admin', 'manager', 'assistant']), // All roles can update status
  statusValidation,
  validateRequest,
  clientController.updateClientStatus
);

// Bulk operations (admin only)
router.post('/bulk/delete',
  hasRole(['admin']),
  clientController.bulkDelete
);

router.post('/bulk/status',
  hasRole(['admin', 'manager']),
  clientController.bulkUpdateStatus
);

// Export clients (manager and admin)
router.get('/export/csv',
  hasRole(['admin', 'manager']),
  clientController.exportClients
);

// Search and filter routes
router.get('/search/advanced', clientController.advancedSearch);
router.get('/stats/by-status', clientController.getStatsByStatus);
router.get('/stats/by-source', clientController.getStatsBySource);

// Assign responsable (manager and admin)
router.patch('/:id/assign',
  hasRole(['admin', 'manager']),
  body('responsableId').isMongoId().withMessage('ID responsable invalide'),
  validateRequest,
  clientController.assignResponsable
);

// Add note (all roles)
router.post('/:id/notes',
  hasRole(['admin', 'manager', 'assistant']),
  body('note').notEmpty().withMessage('La note est requise'),
  validateRequest,
  clientController.addNote
);

// Get status history
router.get('/:id/status-history', clientController.getStatusHistory);

module.exports = router;