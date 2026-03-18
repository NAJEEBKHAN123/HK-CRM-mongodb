// routes/documentRoutes.js
const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const documentController = require('../controllers/documentController');
const { protect } = require('../middleware/auth');
const { hasRole } = require('../middleware/roles');
const { upload } = require('../middleware/upload');
const { uploadLimiter } = require('../middleware/rateLimiter');

// All document routes require authentication
router.use(protect);

// Upload document (with rate limiting)
router.post('/upload',
  uploadLimiter,
  upload.single('document'),
  documentController.uploadDocument
);

// Upload document for specific client/company
router.post('/client/:clientId/upload',
  uploadLimiter,
  hasRole(['admin', 'manager']),
  upload.single('document'),
  documentController.uploadClientDocument
);

router.post('/company/:companyId/upload',
  uploadLimiter,
  hasRole(['admin', 'manager']),
  upload.single('document'),
  documentController.uploadCompanyDocument
);

// Get documents
router.get('/', documentController.getDocuments);
router.get('/client/:clientId', documentController.getClientDocuments);
router.get('/company/:companyId', documentController.getCompanyDocuments);
router.get('/type/:documentType', documentController.getDocumentsByType);

// Get single document (secure access)
router.get('/:id', documentController.getDocument);
router.get('/:id/download', documentController.downloadDocument);
router.get('/:id/view', documentController.viewDocument); // For browser viewing

// Update document metadata
router.patch('/:id',
  hasRole(['admin', 'manager']),
  body('documentType').optional().isString(),
  body('description').optional().isString(),
  documentController.updateDocumentMetadata
);

// Delete document (admin only)
router.delete('/:id',
  hasRole(['admin']),
  documentController.deleteDocument
);

// Bulk operations
router.post('/bulk/delete',
  hasRole(['admin']),
  documentController.bulkDelete
);

// Document access log
router.get('/:id/access-log', documentController.getDocumentAccessLog);

// Expired documents
router.get('/expired/list', documentController.getExpiredDocuments);
router.get('/expiring/:days', documentController.getDocumentsExpiringSoon);

// Document types
router.get('/types/list', documentController.getDocumentTypes);

// Document statistics
router.get('/stats/summary', documentController.getDocumentStats);

module.exports = router;