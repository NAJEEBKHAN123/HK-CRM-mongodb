// controllers/documentController.js
const Document = require('../models/Document');
const Client = require('../models/Client');
const Company = require('../models/Company');
const { logActivity } = require('../utils/logger');
const { storageDir } = require('../middleware/upload');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

// @desc    Upload document (general)
// @route   POST /api/documents/upload
// @access  Private
exports.uploadDocument = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'Aucun fichier fourni' });
    }

    const { 
      documentType, 
      clientId, 
      companyId, 
      description,
      expiryDate 
    } = req.body;

    // Validate client if provided
    if (clientId && !mongoose.Types.ObjectId.isValid(clientId)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    // Validate company if provided
    if (companyId && !mongoose.Types.ObjectId.isValid(companyId)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    // Create document record
    const document = new Document({
      clientId: clientId || null,
      companyId: companyId || null,
      documentType: documentType || 'other',
      originalFilename: req.file.originalname,
      storedFilename: req.file.filename,
      filePath: req.file.path,
      fileSize: req.file.size,
      mimeType: req.file.mimetype,
      uploadedBy: req.user.id,
      description,
      expiryDate: expiryDate || null,
      isPublic: false // MUST be false as per Section 4.5
    });

    await document.save();

    // If linked to company, update company's documents array
    if (companyId) {
      await Company.findByIdAndUpdate(companyId, {
        $push: {
          documents: {
            type: documentType,
            filename: req.file.filename,
            path: req.file.path,
            uploadedAt: new Date(),
            uploadedBy: req.user.id
          }
        }
      });
    }

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPLOAD',
      entityType: 'document',
      entityId: document._id,
      metadata: {
        documentType,
        filename: req.file.originalname,
        size: req.file.size,
        clientId,
        companyId
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.status(201).json({
      success: true,
      message: 'Document téléchargé avec succès',
      data: {
        id: document._id,
        documentType: document.documentType,
        originalFilename: document.originalFilename,
        fileSize: document.fileSize,
        createdAt: document.createdAt
      }
    });

  } catch (error) {
    // Clean up file if database operation failed
    if (req.file && req.file.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }

    console.error('Upload document error:', error);
    res.status(500).json({
      message: 'Erreur lors du téléchargement du document',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Upload document for specific client
// @route   POST /api/documents/client/:clientId/upload
// @access  Private (admin, manager)
exports.uploadClientDocument = async (req, res) => {
  try {
    const { clientId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(clientId)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({ message: 'Client non trouvé' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'Aucun fichier fourni' });
    }

    const { documentType, description } = req.body;

    // Special handling for passport
    if (documentType === 'passeport') {
      // Update client's passport reference
      client.passeport = {
        filename: req.file.filename,
        path: req.file.path,
        uploadedAt: new Date(),
        uploadedBy: req.user.id
      };
      await client.save();
    }

    // Create document record
    const document = new Document({
      clientId,
      documentType: documentType || 'other',
      originalFilename: req.file.originalname,
      storedFilename: req.file.filename,
      filePath: req.file.path,
      fileSize: req.file.size,
      mimeType: req.file.mimetype,
      uploadedBy: req.user.id,
      description
    });

    await document.save();

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPLOAD',
      entityType: 'document',
      entityId: document._id,
      metadata: {
        clientId,
        documentType,
        filename: req.file.originalname
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.status(201).json({
      success: true,
      message: 'Document client téléchargé avec succès',
      data: document
    });

  } catch (error) {
    if (req.file && req.file.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }

    console.error('Upload client document error:', error);
    res.status(500).json({
      message: 'Erreur lors du téléchargement du document client',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Upload document for specific company
// @route   POST /api/documents/company/:companyId/upload
// @access  Private (admin, manager)
exports.uploadCompanyDocument = async (req, res) => {
  try {
    const { companyId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(companyId)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const company = await Company.findById(companyId);
    if (!company) {
      return res.status(404).json({ message: 'Société non trouvée' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'Aucun fichier fourni' });
    }

    const { documentType, description } = req.body;

    // Create document record
    const document = new Document({
      clientId: company.clientId,
      companyId,
      documentType: documentType || 'other',
      originalFilename: req.file.originalname,
      storedFilename: req.file.filename,
      filePath: req.file.path,
      fileSize: req.file.size,
      mimeType: req.file.mimetype,
      uploadedBy: req.user.id,
      description
    });

    await document.save();

    // Update company's documents array
    company.documents.push({
      type: documentType,
      filename: req.file.filename,
      path: req.file.path,
      uploadedAt: new Date(),
      uploadedBy: req.user.id
    });
    await company.save();

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPLOAD',
      entityType: 'document',
      entityId: document._id,
      metadata: {
        companyId,
        documentType,
        filename: req.file.originalname
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.status(201).json({
      success: true,
      message: 'Document société téléchargé avec succès',
      data: document
    });

  } catch (error) {
    if (req.file && req.file.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }

    console.error('Upload company document error:', error);
    res.status(500).json({
      message: 'Erreur lors du téléchargement du document société',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get all documents with filtering
// @route   GET /api/documents
// @access  Private
exports.getDocuments = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      documentType,
      clientId,
      companyId,
      uploadedBy,
      startDate,
      endDate,
      search
    } = req.query;

    const filter = {};

    if (documentType) filter.documentType = documentType;
    if (clientId) filter.clientId = clientId;
    if (companyId) filter.companyId = companyId;
    if (uploadedBy) filter.uploadedBy = uploadedBy;

    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) filter.createdAt.$lte = new Date(endDate);
    }

    if (search) {
      filter.$or = [
        { originalFilename: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } }
      ];
    }

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    const documents = await Document.find(filter)
      .populate('clientId', 'nomContact prenomContact')
      .populate('companyId', 'nomSociete companyNumber')
      .populate('uploadedBy', 'nom prenom email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    const total = await Document.countDocuments(filter);

    res.json({
      success: true,
      data: documents,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });

  } catch (error) {
    console.error('Get documents error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des documents',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get documents by client
// @route   GET /api/documents/client/:clientId
// @access  Private
exports.getClientDocuments = async (req, res) => {
  try {
    const { clientId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(clientId)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    const documents = await Document.find({ clientId })
      .populate('uploadedBy', 'nom prenom')
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      data: documents
    });

  } catch (error) {
    console.error('Get client documents error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des documents client',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get documents by company
// @route   GET /api/documents/company/:companyId
// @access  Private
exports.getCompanyDocuments = async (req, res) => {
  try {
    const { companyId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(companyId)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const documents = await Document.find({ companyId })
      .populate('uploadedBy', 'nom prenom')
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      data: documents
    });

  } catch (error) {
    console.error('Get company documents error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des documents société',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get documents by type
// @route   GET /api/documents/type/:documentType
// @access  Private
exports.getDocumentsByType = async (req, res) => {
  try {
    const { documentType } = req.params;

    const documents = await Document.find({ documentType })
      .populate('clientId', 'nomContact prenomContact')
      .populate('companyId', 'nomSociete')
      .sort({ createdAt: -1 })
      .limit(100);

    res.json({
      success: true,
      data: documents
    });

  } catch (error) {
    console.error('Get documents by type error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des documents par type',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get single document (metadata only)
// @route   GET /api/documents/:id
// @access  Private
exports.getDocument = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID document invalide' });
    }

    const document = await Document.findById(id)
      .populate('clientId', 'nomContact prenomContact email')
      .populate('companyId', 'nomSociete companyNumber')
      .populate('uploadedBy', 'nom prenom email')
      .populate('accessLog.accessedBy', 'nom prenom email');

    if (!document) {
      return res.status(404).json({ message: 'Document non trouvé' });
    }

    res.json({
      success: true,
      data: document
    });

  } catch (error) {
    console.error('Get document error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération du document',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Download document (secure access with logging)
// @route   GET /api/documents/:id/download
// @access  Private
exports.downloadDocument = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID document invalide' });
    }

    const document = await Document.findById(id);

    if (!document) {
      return res.status(404).json({ message: 'Document non trouvé' });
    }

    // Check if file exists
    if (!fs.existsSync(document.filePath)) {
      return res.status(404).json({ message: 'Fichier non trouvé sur le serveur' });
    }

    // Log access (Section 4.5 requirement)
    await document.logAccess(req.user.id, req.ip);

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DOWNLOAD',
      entityType: 'document',
      entityId: document._id,
      metadata: {
        filename: document.originalFilename,
        fileSize: document.fileSize
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    // Set headers for download
    res.setHeader('Content-Type', document.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${document.originalFilename}"`);
    res.setHeader('Content-Length', document.fileSize);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    // Send file
    res.sendFile(document.filePath);

  } catch (error) {
    console.error('Download document error:', error);
    res.status(500).json({
      message: 'Erreur lors du téléchargement du document',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    View document in browser (for PDFs, images)
// @route   GET /api/documents/:id/view
// @access  Private
exports.viewDocument = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID document invalide' });
    }

    const document = await Document.findById(id);

    if (!document) {
      return res.status(404).json({ message: 'Document non trouvé' });
    }

    // Check if file exists
    if (!fs.existsSync(document.filePath)) {
      return res.status(404).json({ message: 'Fichier non trouvé sur le serveur' });
    }

    // Only allow viewing for certain types
    const viewableTypes = ['image/jpeg', 'image/png', 'application/pdf'];
    if (!viewableTypes.includes(document.mimeType)) {
      return res.status(400).json({ 
        message: 'Ce type de fichier ne peut pas être affiché. Utilisez le téléchargement.' 
      });
    }

    // Log access
    await document.logAccess(req.user.id, req.ip);

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'document',
      entityId: document._id,
      metadata: {
        filename: document.originalFilename,
        action: 'view_in_browser'
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    // Set headers for viewing
    res.setHeader('Content-Type', document.mimeType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    // Send file
    res.sendFile(document.filePath);

  } catch (error) {
    console.error('View document error:', error);
    res.status(500).json({
      message: 'Erreur lors de l\'affichage du document',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update document metadata
// @route   PATCH /api/documents/:id
// @access  Private (admin, manager)
exports.updateDocumentMetadata = async (req, res) => {
  try {
    const { id } = req.params;
    const { documentType, description, expiryDate } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID document invalide' });
    }

    const document = await Document.findById(id);

    if (!document) {
      return res.status(404).json({ message: 'Document non trouvé' });
    }

    // Update fields
    if (documentType) document.documentType = documentType;
    if (description !== undefined) document.description = description;
    if (expiryDate) document.expiryDate = expiryDate;

    await document.save();

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'document',
      entityId: document._id,
      changes: { documentType, description, expiryDate },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Document mis à jour avec succès',
      data: document
    });

  } catch (error) {
    console.error('Update document error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du document',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Delete document
// @route   DELETE /api/documents/:id
// @access  Private (admin only)
exports.deleteDocument = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID document invalide' });
    }

    const document = await Document.findById(id);

    if (!document) {
      return res.status(404).json({ message: 'Document non trouvé' });
    }

    // Delete physical file
    if (fs.existsSync(document.filePath)) {
      fs.unlinkSync(document.filePath);
    }

    // Remove reference from company if linked
    if (document.companyId) {
      await Company.findByIdAndUpdate(document.companyId, {
        $pull: {
          documents: { filename: document.storedFilename }
        }
      });
    }

    // Remove reference from client if passport
    if (document.documentType === 'passeport' && document.clientId) {
      await Client.findByIdAndUpdate(document.clientId, {
        $unset: { passeport: 1 }
      });
    }

    // Delete document record
    await Document.findByIdAndDelete(id);

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DELETE',
      entityType: 'document',
      entityId: id,
      metadata: {
        filename: document.originalFilename,
        documentType: document.documentType
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Document supprimé avec succès'
    });

  } catch (error) {
    console.error('Delete document error:', error);
    res.status(500).json({
      message: 'Erreur lors de la suppression du document',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Bulk delete documents
// @route   POST /api/documents/bulk/delete
// @access  Private (admin only)
exports.bulkDelete = async (req, res) => {
  try {
    const { ids } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: 'Liste d\'IDs invalide' });
    }

    const results = {
      success: [],
      failed: []
    };

    for (const id of ids) {
      try {
        const document = await Document.findById(id);
        
        if (document) {
          // Delete physical file
          if (fs.existsSync(document.filePath)) {
            fs.unlinkSync(document.filePath);
          }
          
          // Delete record
          await Document.findByIdAndDelete(id);
          results.success.push(id);
        } else {
          results.failed.push({ id, reason: 'Document non trouvé' });
        }
      } catch (error) {
        results.failed.push({ id, reason: error.message });
      }
    }

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DELETE',
      entityType: 'document',
      metadata: { bulk: true, success: results.success.length },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: `${results.success.length} documents supprimés`,
      results
    });

  } catch (error) {
    console.error('Bulk delete error:', error);
    res.status(500).json({
      message: 'Erreur lors de la suppression multiple',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get document access log
// @route   GET /api/documents/:id/access-log
// @access  Private (admin, manager)
exports.getDocumentAccessLog = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID document invalide' });
    }

    const document = await Document.findById(id)
      .select('accessLog originalFilename')
      .populate('accessLog.accessedBy', 'nom prenom email');

    if (!document) {
      return res.status(404).json({ message: 'Document non trouvé' });
    }

    res.json({
      success: true,
      filename: document.originalFilename,
      accessLog: document.accessLog.sort((a, b) => b.accessedAt - a.accessedAt)
    });

  } catch (error) {
    console.error('Get access log error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération du journal d\'accès',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get expired documents
// @route   GET /api/documents/expired/list
// @access  Private
exports.getExpiredDocuments = async (req, res) => {
  try {
    const now = new Date();

    const documents = await Document.find({
      expiryDate: { $lt: now }
    })
      .populate('clientId', 'nomContact prenomContact')
      .populate('companyId', 'nomSociete')
      .sort({ expiryDate: 1 });

    res.json({
      success: true,
      data: documents
    });

  } catch (error) {
    console.error('Get expired documents error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des documents expirés',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get documents expiring soon
// @route   GET /api/documents/expiring/:days?
// @access  Private
exports.getDocumentsExpiringSoon = async (req, res) => {
  try {
    const days = parseInt(req.params.days) || 30;
    const now = new Date();
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + days);

    const documents = await Document.find({
      expiryDate: {
        $gte: now,
        $lte: futureDate
      }
    })
      .populate('clientId', 'nomContact prenomContact email')
      .populate('companyId', 'nomSociete')
      .sort({ expiryDate: 1 });

    res.json({
      success: true,
      data: documents
    });

  } catch (error) {
    console.error('Get expiring documents error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des documents expirant',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get document types list
// @route   GET /api/documents/types/list
// @access  Private
exports.getDocumentTypes = async (req, res) => {
  try {
    const types = [
      { value: 'passeport', label: 'Passeport' },
      { value: 'nnc1', label: 'NNC1' },
      { value: 'certificate_incorporation', label: 'Certificat d\'Incorporation' },
      { value: 'br_certificate', label: 'Certificat BR' },
      { value: 'annual_return', label: 'Rapport Annuel' },
      { value: 'justificatif_domicile', label: 'Justificatif de Domicile' },
      { value: 'certificat_enregistrement', label: 'Certificat d\'Enregistrement' },
      { value: 'kyc', label: 'KYC' },
      { value: 'other', label: 'Autre' }
    ];

    res.json({
      success: true,
      data: types
    });

  } catch (error) {
    console.error('Get document types error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des types de documents',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get document statistics
// @route   GET /api/documents/stats/summary
// @access  Private
exports.getDocumentStats = async (req, res) => {
  try {
    const total = await Document.countDocuments();
    
    const byType = await Document.aggregate([
      {
        $group: {
          _id: '$documentType',
          count: { $sum: 1 },
          totalSize: { $sum: '$fileSize' }
        }
      }
    ]);

    const totalSize = await Document.aggregate([
      {
        $group: {
          _id: null,
          total: { $sum: '$fileSize' }
        }
      }
    ]);

    const recentUploads = await Document.find()
      .sort({ createdAt: -1 })
      .limit(10)
      .populate('uploadedBy', 'nom prenom');

    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

    const expiringSoon = await Document.countDocuments({
      expiryDate: {
        $gte: now,
        $lte: thirtyDaysFromNow
      }
    });

    res.json({
      success: true,
      data: {
        total,
        totalSize: totalSize[0]?.total || 0,
        byType,
        recentUploads,
        expiringSoon
      }
    });

  } catch (error) {
    console.error('Get document stats error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};