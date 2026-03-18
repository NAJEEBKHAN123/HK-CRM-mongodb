// routes/userRoutes.js
const express = require('express');
const router = express.Router();
const { body, query } = require('express-validator');
const userController = require('../controllers/userController');
const { protect } = require('../middleware/auth');
const { isAdmin, isManager } = require('../middleware/roles');
const { validateRequest } = require('../middleware/validateRequest');

// All user routes require authentication
router.use(protect);

// Validation rules
const userValidation = [
  body('email').isEmail().withMessage('Email invalide'),
  body('password').isLength({ min: 8 }).withMessage('Le mot de passe doit contenir au moins 8 caractères'),
  body('nom').notEmpty().withMessage('Le nom est requis'),
  body('prenom').notEmpty().withMessage('Le prénom est requis'),
  body('role').isIn(['admin', 'manager', 'assistant']).withMessage('Rôle invalide')
];

const userUpdateValidation = [
  body('email').optional().isEmail().withMessage('Email invalide'),
  body('nom').optional().notEmpty().withMessage('Le nom ne peut pas être vide'),
  body('prenom').optional().notEmpty().withMessage('Le prénom ne peut pas être vide'),
  body('role').optional().isIn(['admin', 'manager', 'assistant']).withMessage('Rôle invalide'),
  body('isActive').optional().isBoolean().withMessage('Statut actif invalide')
];

const passwordValidation = [
  body('currentPassword').notEmpty().withMessage('Le mot de passe actuel est requis'),
  body('newPassword').isLength({ min: 8 }).withMessage('Le nouveau mot de passe doit contenir au moins 8 caractères')
];

// Routes accessible by all authenticated users
router.get('/profile', userController.getProfile);
router.put('/profile', userController.updateProfile);
router.post('/profile/change-password', passwordValidation, validateRequest, userController.changePassword);
router.post('/profile/2fa/disable', userController.disable2FA);
router.get('/profile/activity', userController.getMyActivity);

// Admin only routes
router.route('/')
  .get(isAdmin, userController.getUsers)
  .post(isAdmin, userValidation, validateRequest, userController.createUser);

router.route('/:id')
  .get(isAdmin, userController.getUserById)
  .put(isAdmin, userUpdateValidation, validateRequest, userController.updateUser)
  .delete(isAdmin, userController.deleteUser);

// Admin user management
router.patch('/:id/role', 
  isAdmin,
  body('role').isIn(['admin', 'manager', 'assistant']).withMessage('Rôle invalide'),
  validateRequest,
  userController.updateUserRole
);

router.patch('/:id/status',
  isAdmin,
  body('isActive').isBoolean().withMessage('Statut invalide'),
  validateRequest,
  userController.toggleUserStatus
);

router.post('/:id/reset-2fa',
  isAdmin,
  userController.resetUser2FA
);

router.post('/:id/reset-password',
  isAdmin,
  userController.resetUserPassword
);

// Manager and Admin routes
router.get('/team/overview', isManager, userController.getTeamOverview);
router.get('/team/activity', isManager, userController.getTeamActivity);
router.get('/team/performance', isManager, userController.getTeamPerformance);

// Export users (admin only)
router.get('/export/csv', isAdmin, userController.exportUsers);

// Activity logs (admin only)
router.get('/logs/all', isAdmin, userController.getAllActivityLogs);
router.get('/logs/user/:userId', isAdmin, userController.getUserActivityLogs);

module.exports = router;