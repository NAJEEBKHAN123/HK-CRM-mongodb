// controllers/companyController.js
const Company = require('../models/Company');
const Client = require('../models/Client');
const Document = require('../models/Document');
const Reminder = require('../models/Reminder');
const { logActivity } = require('../utils/logger');
const mongoose = require('mongoose');

// @desc    Get all companies with filtering
// @route   GET /api/companies
// @access  Private
exports.getCompanies = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search,
      statut,
      clientId,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    const filter = {};

    if (search) {
      filter.$or = [
        { nomSociete: { $regex: search, $options: 'i' } },
        { companyNumber: { $regex: search, $options: 'i' } }
      ];
    }

    if (statut) filter.statut = statut;
    if (clientId) filter.clientId = clientId;

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    const sort = {};
    sort[sortBy] = sortOrder === 'desc' ? -1 : 1;

    const companies = await Company.find(filter)
      .populate('clientId', 'nomContact prenomContact email')
      .populate('createdBy', 'nom prenom')
      .sort(sort)
      .skip(skip)
      .limit(limitNum);

    const total = await Company.countDocuments(filter);

    // Add expiry status
    const companiesWithStatus = companies.map(company => {
      const companyObj = company.toObject();
      const now = new Date();
      const thirtyDaysFromNow = new Date();
      thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

      companyObj.expiryStatus = {
        br: company.brExpiryDate <= thirtyDaysFromNow ? 'expiring_soon' : 'ok',
        annualReturn: company.annualReturnDueDate <= thirtyDaysFromNow ? 'expiring_soon' : 'ok'
      };

      return companyObj;
    });

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'company',
      metadata: { filter, page: pageNum },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      data: companiesWithStatus,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });

  } catch (error) {
    console.error('Get companies error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des sociétés',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get single company by ID
// @route   GET /api/companies/:id
// @access  Private
exports.getCompanyById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const company = await Company.findById(id)
      .populate('clientId')
      .populate('createdBy', 'nom prenom email')
      .populate('updatedBy', 'nom prenom email')
      .populate('documents.uploadedBy', 'nom prenom');

    if (!company) {
      return res.status(404).json({ message: 'Société non trouvée' });
    }

    // Get upcoming reminders for this company
    const reminders = await Reminder.find({
      companyId: id,
      status: 'pending',
      dueDate: { $gte: new Date() }
    }).sort({ dueDate: 1 });

    // Get client info
    const client = await Client.findById(company.clientId)
      .select('nomContact prenomContact email telephone');

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'company',
      entityId: company._id,
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      data: {
        company,
        client,
        reminders
      }
    });

  } catch (error) {
    console.error('Get company by ID error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération de la société',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Create new company
// @route   POST /api/companies
// @access  Private (admin, manager)
exports.createCompany = async (req, res) => {
  try {
    // Check if client exists
    const client = await Client.findById(req.body.clientId);
    if (!client) {
      return res.status(404).json({ message: 'Client non trouvé' });
    }

    // Check if company number already exists
    const existingCompany = await Company.findOne({ companyNumber: req.body.companyNumber });
    if (existingCompany) {
      return res.status(400).json({ 
        message: 'Une société avec ce numéro existe déjà' 
      });
    }

    const companyData = {
      ...req.body,
      createdBy: req.user.id,
      updatedBy: req.user.id,
      kyc: req.body.kyc || {}
    };

    const company = new Company(companyData);
    await company.save();

    await company.populate('clientId', 'nomContact prenomContact email');

    // Create reminders for important dates
    await createCompanyReminders(company, req.user.id);

    // Update client's dejaSocieteHK flag if needed
    if (!client.dejaSocieteHK) {
      client.dejaSocieteHK = true;
      await client.save();
    }

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'CREATE',
      entityType: 'company',
      entityId: company._id,
      changes: { after: companyData },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.status(201).json({
      success: true,
      message: 'Société créée avec succès',
      data: company
    });

  } catch (error) {
    console.error('Create company error:', error);
    res.status(500).json({
      message: 'Erreur lors de la création de la société',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update company
// @route   PUT /api/companies/:id
// @access  Private (admin, manager)
exports.updateCompany = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const company = await Company.findById(id);
    if (!company) {
      return res.status(404).json({ message: 'Société non trouvée' });
    }

    // Store old data for logging
    const oldData = company.toObject();

    // Update fields
    Object.keys(req.body).forEach(key => {
      if (key !== '_id' && key !== 'createdAt' && key !== 'documents' && key !== 'reminders') {
        company[key] = req.body[key];
      }
    });

    company.updatedBy = req.user.id;
    await company.save();

    await company.populate('clientId', 'nomContact prenomContact email');

    // Update reminders if dates changed
    if (req.body.brExpiryDate || req.body.annualReturnDueDate) {
      await updateCompanyReminders(company, req.user.id);
    }

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'company',
      entityId: company._id,
      changes: {
        before: oldData,
        after: company.toObject(),
        fields: Object.keys(req.body)
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Société mise à jour avec succès',
      data: company
    });

  } catch (error) {
    console.error('Update company error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour de la société',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Delete company
// @route   DELETE /api/companies/:id
// @access  Private (admin only)
exports.deleteCompany = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    // Check for related documents
    const documentsCount = await Document.countDocuments({ companyId: id });
    if (documentsCount > 0) {
      return res.status(400).json({
        message: 'Impossible de supprimer cette société car elle a des documents associés',
        details: { documents: documentsCount }
      });
    }

    const company = await Company.findByIdAndDelete(id);

    if (!company) {
      return res.status(404).json({ message: 'Société non trouvée' });
    }

    // Delete related reminders
    await Reminder.deleteMany({ companyId: id });

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DELETE',
      entityType: 'company',
      entityId: id,
      changes: { deleted: company.toObject() },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Société supprimée avec succès'
    });

  } catch (error) {
    console.error('Delete company error:', error);
    res.status(500).json({
      message: 'Erreur lors de la suppression de la société',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update KYC data
// @route   PATCH /api/companies/:id/kyc
// @access  Private (admin, manager)
exports.updateKYC = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const company = await Company.findById(id);
    if (!company) {
      return res.status(404).json({ message: 'Société non trouvée' });
    }

    const oldKYC = { ...company.kyc };

    // Update KYC fields
    company.kyc = {
      ...company.kyc,
      ...req.body.kyc
    };

    company.updatedBy = req.user.id;
    await company.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'company',
      entityId: company._id,
      changes: {
        field: 'kyc',
        before: oldKYC,
        after: company.kyc
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'KYC mis à jour avec succès',
      data: company.kyc
    });

  } catch (error) {
    console.error('Update KYC error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du KYC',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get KYC data
// @route   GET /api/companies/:id/kyc
// @access  Private
exports.getKYC = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const company = await Company.findById(id).select('kyc');

    if (!company) {
      return res.status(404).json({ message: 'Société non trouvée' });
    }

    res.json({
      success: true,
      data: company.kyc || {}
    });

  } catch (error) {
    console.error('Get KYC error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération du KYC',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Upload document for company
// @route   POST /api/companies/:id/documents
// @access  Private (admin, manager)
exports.uploadDocument = async (req, res) => {
  try {
    const { id } = req.params;
    const { documentType, description } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const company = await Company.findById(id);
    if (!company) {
      return res.status(404).json({ message: 'Société non trouvée' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'Aucun fichier fourni' });
    }

    // Create document record
    const document = new Document({
      clientId: company.clientId,
      companyId: company._id,
      documentType,
      originalFilename: req.file.originalname,
      storedFilename: req.file.filename,
      filePath: req.file.path,
      fileSize: req.file.size,
      mimeType: req.file.mimetype,
      uploadedBy: req.user.id,
      description
    });

    await document.save();

    // Add reference to company
    company.documents.push({
      type: documentType,
      filename: req.file.filename,
      path: req.file.path,
      uploadedAt: new Date(),
      uploadedBy: req.user.id
    });

    await company.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPLOAD',
      entityType: 'document',
      entityId: document._id,
      metadata: {
        companyId: company._id,
        documentType,
        filename: req.file.originalname
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.status(201).json({
      success: true,
      message: 'Document téléchargé avec succès',
      data: document
    });

  } catch (error) {
    console.error('Upload document error:', error);
    res.status(500).json({
      message: 'Erreur lors du téléchargement du document',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get company documents
// @route   GET /api/companies/:id/documents
// @access  Private
exports.getDocuments = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const documents = await Document.find({ companyId: id })
      .populate('uploadedBy', 'nom prenom email')
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      data: documents
    });

  } catch (error) {
    console.error('Get documents error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des documents',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Delete company document
// @route   DELETE /api/companies/:id/documents/:docId
// @access  Private (admin only)
exports.deleteDocument = async (req, res) => {
  try {
    const { id, docId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(docId)) {
      return res.status(400).json({ message: 'ID invalide' });
    }

    const company = await Company.findById(id);
    if (!company) {
      return res.status(404).json({ message: 'Société non trouvée' });
    }

    // Remove from company documents array
    company.documents = company.documents.filter(doc => doc._id.toString() !== docId);
    await company.save();

    // Delete document record (actual file deletion handled by file controller)
    await Document.findByIdAndDelete(docId);

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DELETE',
      entityType: 'document',
      entityId: docId,
      metadata: { companyId: id },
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

// @desc    Update company status
// @route   PATCH /api/companies/:id/status
// @access  Private (admin, manager)
exports.updateCompanyStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { statut } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const company = await Company.findById(id);
    if (!company) {
      return res.status(404).json({ message: 'Société non trouvée' });
    }

    const oldStatus = company.statut;
    company.statut = statut;
    company.updatedBy = req.user.id;
    await company.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'company',
      entityId: company._id,
      changes: {
        field: 'statut',
        from: oldStatus,
        to: statut
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Statut mis à jour avec succès',
      data: { statut: company.statut }
    });

  } catch (error) {
    console.error('Update status error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du statut',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get companies by client
// @route   GET /api/companies/client/:clientId
// @access  Private
exports.getCompaniesByClient = async (req, res) => {
  try {
    const { clientId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(clientId)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    const companies = await Company.find({ clientId })
      .select('-kyc')
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      data: companies
    });

  } catch (error) {
    console.error('Get companies by client error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des sociétés',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get companies with BR expiring soon
// @route   GET /api/companies/expiring/br
// @access  Private
exports.getCompaniesWithBRExpiring = async (req, res) => {
  try {
    const { days = 30 } = req.query;
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + parseInt(days));

    const companies = await Company.find({
      brExpiryDate: {
        $lte: futureDate,
        $gte: new Date()
      },
      statut: 'Active'
    })
      .populate('clientId', 'nomContact prenomContact email telephone')
      .sort({ brExpiryDate: 1 });

    res.json({
      success: true,
      data: companies
    });

  } catch (error) {
    console.error('Get BR expiring error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des BR expirant',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get companies with Annual Return due soon
// @route   GET /api/companies/expiring/annual-return
// @access  Private
exports.getCompaniesWithAnnualReturnDue = async (req, res) => {
  try {
    const { days = 30 } = req.query;
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + parseInt(days));

    const companies = await Company.find({
      annualReturnDueDate: {
        $lte: futureDate,
        $gte: new Date()
      },
      statut: 'Active'
    })
      .populate('clientId', 'nomContact prenomContact email telephone')
      .sort({ annualReturnDueDate: 1 });

    res.json({
      success: true,
      data: companies
    });

  } catch (error) {
    console.error('Get Annual Return due error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des rapports annuels',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get expiry summary statistics
// @route   GET /api/companies/stats/expiry-summary
// @access  Private
exports.getExpirySummary = async (req, res) => {
  try {
    const now = new Date();
    const thirtyDays = new Date();
    thirtyDays.setDate(thirtyDays.getDate() + 30);
    const sixtyDays = new Date();
    sixtyDays.setDate(sixtyDays.getDate() + 60);
    const ninetyDays = new Date();
    ninetyDays.setDate(ninetyDays.getDate() + 90);

    // BR Expiry stats
    const brStats = {
      expired: await Company.countDocuments({
        brExpiryDate: { $lt: now },
        statut: 'Active'
      }),
      expiring30: await Company.countDocuments({
        brExpiryDate: { $gte: now, $lte: thirtyDays },
        statut: 'Active'
      }),
      expiring60: await Company.countDocuments({
        brExpiryDate: { $gt: thirtyDays, $lte: sixtyDays },
        statut: 'Active'
      }),
      expiring90: await Company.countDocuments({
        brExpiryDate: { $gt: sixtyDays, $lte: ninetyDays },
        statut: 'Active'
      })
    };

    // Annual Return stats
    const arStats = {
      expired: await Company.countDocuments({
        annualReturnDueDate: { $lt: now },
        statut: 'Active'
      }),
      expiring30: await Company.countDocuments({
        annualReturnDueDate: { $gte: now, $lte: thirtyDays },
        statut: 'Active'
      }),
      expiring60: await Company.countDocuments({
        annualReturnDueDate: { $gt: thirtyDays, $lte: sixtyDays },
        statut: 'Active'
      }),
      expiring90: await Company.countDocuments({
        annualReturnDueDate: { $gt: sixtyDays, $lte: ninetyDays },
        statut: 'Active'
      })
    };

    res.json({
      success: true,
      data: {
        br: brStats,
        annualReturn: arStats,
        totalActive: await Company.countDocuments({ statut: 'Active' })
      }
    });

  } catch (error) {
    console.error('Get expiry summary error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Advanced search for companies
// @route   GET /api/companies/search/advanced
// @access  Private
exports.advancedSearch = async (req, res) => {
  try {
    const {
      nomSociete,
      companyNumber,
      statut,
      clientNom,
      dateIncorporationDebut,
      dateIncorporationFin,
      brExpiryDebut,
      brExpiryFin,
      hasKYC
    } = req.query;

    const filter = {};

    if (nomSociete) filter.nomSociete = { $regex: nomSociete, $options: 'i' };
    if (companyNumber) filter.companyNumber = { $regex: companyNumber, $options: 'i' };
    if (statut) filter.statut = statut;

    if (dateIncorporationDebut || dateIncorporacionFin) {
      filter.dateIncorporation = {};
      if (dateIncorporationDebut) filter.dateIncorporation.$gte = new Date(dateIncorporationDebut);
      if (dateIncorporationFin) filter.dateIncorporation.$lte = new Date(dateIncorporationFin);
    }

    if (brExpiryDebut || brExpiryFin) {
      filter.brExpiryDate = {};
      if (brExpiryDebut) filter.brExpiryDate.$gte = new Date(brExpiryDebut);
      if (brExpiryFin) filter.brExpiryDate.$lte = new Date(brExpiryFin);
    }

    if (hasKYC === 'true') {
      filter['kyc.nom'] = { $exists: true, $ne: '' };
    } else if (hasKYC === 'false') {
      filter.$or = [
        { 'kyc.nom': { $exists: false } },
        { 'kyc.nom': '' }
      ];
    }

    // If searching by client name
    if (clientNom) {
      const clients = await Client.find({
        $or: [
          { nomContact: { $regex: clientNom, $options: 'i' } },
          { prenomContact: { $regex: clientNom, $options: 'i' } }
        ]
      }).select('_id');
      
      filter.clientId = { $in: clients.map(c => c._id) };
    }

    const companies = await Company.find(filter)
      .populate('clientId', 'nomContact prenomContact email')
      .limit(100);

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'company',
      metadata: { search: filter, results: companies.length },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      count: companies.length,
      data: companies
    });

  } catch (error) {
    console.error('Advanced search error:', error);
    res.status(500).json({
      message: 'Erreur lors de la recherche avancée',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Export companies to CSV
// @route   GET /api/companies/export/csv
// @access  Private (admin, manager)
exports.exportCompanies = async (req, res) => {
  try {
    const companies = await Company.find({})
      .populate('clientId', 'nomContact prenomContact email')
      .lean();

    // Create CSV header
    const fields = [
      'Nom Société',
      'Numéro Société',
      'Date Incorporation',
      'Actionnaire',
      'Directeur',
      'Secrétaire',
      'Adresse',
      'Date Expiration BR',
      'Date Rapport Annuel',
      'Statut',
      'Client',
      'Email Client',
      'Créé le'
    ];

    let csv = fields.join(',') + '\n';

    companies.forEach(company => {
      const row = [
        `"${company.nomSociete || ''}"`,
        `"${company.companyNumber || ''}"`,
        `"${company.dateIncorporation ? new Date(company.dateIncorporation).toLocaleDateString('fr-FR') : ''}"`,
        `"${company.shareholder || ''}"`,
        `"${company.director || ''}"`,
        `"${company.secretary || ''}"`,
        `"${company.registeredAddress || ''}"`,
        `"${company.brExpiryDate ? new Date(company.brExpiryDate).toLocaleDateString('fr-FR') : ''}"`,
        `"${company.annualReturnDueDate ? new Date(company.annualReturnDueDate).toLocaleDateString('fr-FR') : ''}"`,
        `"${company.statut || ''}"`,
        `"${company.clientId ? company.clientId.nomContact + ' ' + company.clientId.prenomContact : ''}"`,
        `"${company.clientId ? company.clientId.email : ''}"`,
        `"${new Date(company.createdAt).toLocaleDateString('fr-FR')}"`
      ];
      csv += row.join(',') + '\n';
    });

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'EXPORT',
      entityType: 'company',
      metadata: { format: 'csv', count: companies.length },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=companies.csv');
    res.send(csv);

  } catch (error) {
    console.error('Export error:', error);
    res.status(500).json({
      message: 'Erreur lors de l\'export',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// Helper function to create reminders for new company
async function createCompanyReminders(company, userId) {
  try {
    const reminders = [];

    // BR Renewal reminder
    if (company.brExpiryDate) {
      reminders.push({
        type: 'br_renewal',
        clientId: company.clientId,
        companyId: company._id,
        title: `Renouvellement BR - ${company.nomSociete}`,
        description: `La Business Registration de ${company.nomSociete} expire le ${company.brExpiryDate.toLocaleDateString('fr-FR')}`,
        dueDate: company.brExpiryDate,
        reminderDate: new Date(company.brExpiryDate.getTime() - (30 * 24 * 60 * 60 * 1000)), // 30 days before
        daysBeforeExpiry: 30,
        createdBy: userId
      });
    }

    // Annual Return reminder
    if (company.annualReturnDueDate) {
      reminders.push({
        type: 'annual_return',
        clientId: company.clientId,
        companyId: company._id,
        title: `Rapport Annuel - ${company.nomSociete}`,
        description: `Le rapport annuel de ${company.nomSociete} est dû le ${company.annualReturnDueDate.toLocaleDateString('fr-FR')}`,
        dueDate: company.annualReturnDueDate,
        reminderDate: new Date(company.annualReturnDueDate.getTime() - (30 * 24 * 60 * 60 * 1000)),
        daysBeforeExpiry: 30,
        createdBy: userId
      });
    }

    if (reminders.length > 0) {
      await Reminder.insertMany(reminders);
    }
  } catch (error) {
    console.error('Error creating company reminders:', error);
  }
}

// Helper function to update reminders when dates change
async function updateCompanyReminders(company, userId) {
  try {
    // Delete existing pending reminders
    await Reminder.deleteMany({
      companyId: company._id,
      status: 'pending'
    });

    // Create new ones
    await createCompanyReminders(company, userId);
  } catch (error) {
    console.error('Error updating company reminders:', error);
  }
}