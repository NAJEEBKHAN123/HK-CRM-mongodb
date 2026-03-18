// routes/reminderRoutes.js
const express = require('express');
const router = express.Router();
const { body, query } = require('express-validator');
const reminderController = require('../controllers/reminderController');
const { protect } = require('../middleware/auth');
const { hasRole } = require('../middleware/roles');
const { validateRequest } = require('../middleware/validateRequest');

// All reminder routes require authentication
router.use(protect);

// Validation rules
const reminderValidation = [
  body('type').isIn([
    'annual_return', 'br_renewal', 'service_renewal', 
    'payment_due', 'document_expiry', 'task', 'follow_up'
  ]).withMessage('Type de rappel invalide'),
  body('clientId').isMongoId().withMessage('ID client invalide'),
  body('title').notEmpty().withMessage('Le titre est requis'),
  body('dueDate').isISO8601().withMessage('Date d\'échéance invalide'),
  body('reminderDate').isISO8601().withMessage('Date de rappel invalide'),
  body('priority').optional().isIn(['low', 'medium', 'high', 'urgent']).withMessage('Priorité invalide')
];

// Routes
router.route('/')
  .get(reminderController.getReminders)
  .post(
    hasRole(['admin', 'manager']),
    reminderValidation,
    validateRequest,
    reminderController.createReminder
  );

router.route('/:id')
  .get(reminderController.getReminderById)
  .put(
    hasRole(['admin', 'manager']),
    reminderValidation,
    validateRequest,
    reminderController.updateReminder
  )
  .delete(
    hasRole(['admin']),
    reminderController.deleteReminder
  );

// Status updates
router.patch('/:id/acknowledge',
  reminderController.acknowledgeReminder
);

router.patch('/:id/complete',
  hasRole(['admin', 'manager']),
  reminderController.completeReminder
);

router.patch('/:id/cancel',
  hasRole(['admin', 'manager']),
  reminderController.cancelReminder
);

router.patch('/:id/snooze',
  body('days').isInt({ min: 1, max: 30 }).withMessage('Nombre de jours invalide'),
  validateRequest,
  reminderController.snoozeReminder
);

// Get reminders by type
router.get('/type/:type', reminderController.getRemindersByType);

// Get reminders by client
router.get('/client/:clientId', reminderController.getRemindersByClient);

// Get reminders by company
router.get('/company/:companyId', reminderController.getRemindersByCompany);

// Today's reminders
router.get('/dashboard/today', reminderController.getTodaysReminders);

// Upcoming reminders
router.get('/upcoming/:days', reminderController.getUpcomingReminders);

// Overdue reminders
router.get('/overdue', reminderController.getOverdueReminders);

// Statistics
router.get('/stats/summary', reminderController.getReminderStats);

// Bulk operations
router.post('/bulk/acknowledge',
  reminderController.bulkAcknowledge
);

router.post('/bulk/complete',
  hasRole(['admin', 'manager']),
  reminderController.bulkComplete
);

// Manual trigger (admin only)
router.post('/trigger/check',
  hasRole(['admin']),
  reminderController.manualTriggerCheck
);

// Settings
router.get('/settings/defaults',
  hasRole(['admin']),
  reminderController.getDefaultSettings
);

router.put('/settings/defaults',
  hasRole(['admin']),
  reminderController.updateDefaultSettings
);

module.exports = router;