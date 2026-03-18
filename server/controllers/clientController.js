// controllers/clientController.js
const Client = require('../models/Client');
const Company = require('../models/Company');
const Invoice = require('../models/Invoice');
const Document = require('../models/Document');
const { logActivity } = require('../utils/logger');
const mongoose = require('mongoose');

// @desc    Get all clients with filtering and pagination
// @route   GET /api/clients
// @access  Private (all roles)
exports.getClients = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search,
      statut,
      type,
      source,
      responsable,
      dejaSocieteHK,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    // Build filter object
    const filter = {};

    if (search) {
      filter.$or = [
        { nomContact: { $regex: search, $options: 'i' } },
        { prenomContact: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { nomSociete: { $regex: search, $options: 'i' } }
      ];
    }

    if (statut) filter.statut = statut;
    if (type) filter.type = type;
    if (source) filter.source = source;
    if (responsable) filter.responsableInterne = responsable;
    if (dejaSocieteHK !== undefined) filter.dejaSocieteHK = dejaSocieteHK === 'true';

    // Pagination
    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    // Sorting
    const sort = {};
    sort[sortBy] = sortOrder === 'desc' ? -1 : 1;

    // Execute query
    const clients = await Client.find(filter)
      .populate('responsableInterne', 'nom prenom email')
      .populate('createdBy', 'nom prenom')
      .populate('updatedBy', 'nom prenom')
      .sort(sort)
      .skip(skip)
      .limit(limitNum);

    // Get total count
    const total = await Client.countDocuments(filter);

    // Get additional stats for each client
    const clientsWithStats = await Promise.all(clients.map(async (client) => {
      const clientObj = client.toObject();
      
      // Count companies
      const companiesCount = await Company.countDocuments({ clientId: client._id });
      
      // Count pending invoices
      const pendingInvoices = await Invoice.countDocuments({ 
        clientId: client._id,
        statutPaiement: { $in: ['En attente', 'Partiel'] }
      });
      
      // Get latest activity
      const latestActivity = await ActivityLog.findOne({
        entityType: 'client',
        entityId: client._id
      }).sort({ createdAt: -1 });

      return {
        ...clientObj,
        stats: {
          companiesCount,
          pendingInvoices,
          latestActivity: latestActivity?.createdAt
        }
      };
    }));

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'client',
      metadata: { filter, page: pageNum, limit: limitNum },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      data: clientsWithStats,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });

  } catch (error) {
    console.error('Get clients error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des clients',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get single client by ID
// @route   GET /api/clients/:id
// @access  Private (all roles)
exports.getClientById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    const client = await Client.findById(id)
      .populate('responsableInterne', 'nom prenom email role')
      .populate('createdBy', 'nom prenom email')
      .populate('updatedBy', 'nom prenom email')
      .populate('statutHistory.changedBy', 'nom prenom email');

    if (!client) {
      return res.status(404).json({ message: 'Client non trouvé' });
    }

    // Get related data
    const companies = await Company.find({ clientId: id })
      .select('-kyc -documents')
      .sort({ createdAt: -1 });

    const invoices = await Invoice.find({ clientId: id })
      .sort({ dateFacture: -1 })
      .limit(10);

    const documents = await Document.find({ clientId: id })
      .sort({ createdAt: -1 })
      .limit(10);

    // Get upcoming reminders
    const reminders = await Reminder.find({
      clientId: id,
      status: 'pending',
      dueDate: { $gte: new Date() }
    }).sort({ dueDate: 1 });

    // Log view activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'client',
      entityId: client._id,
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      data: {
        client,
        related: {
          companies,
          invoices,
          documents,
          reminders
        }
      }
    });

  } catch (error) {
    console.error('Get client by ID error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération du client',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Create new client
// @route   POST /api/clients
// @access  Private (admin, manager)
exports.createClient = async (req, res) => {
  try {
    const clientData = {
      ...req.body,
      createdBy: req.user.id,
      updatedBy: req.user.id,
      statutHistory: [{
        from: '',
        to: req.body.statut || 'Nouveau lead',
        changedBy: req.user.id,
        changedAt: new Date(),
        notes: 'Création du client'
      }]
    };

    const client = new Client(clientData);
    await client.save();

    // Populate for response
    await client.populate('responsableInterne', 'nom prenom email');
    await client.populate('createdBy', 'nom prenom email');

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'CREATE',
      entityType: 'client',
      entityId: client._id,
      changes: { after: clientData },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.status(201).json({
      success: true,
      message: 'Client créé avec succès',
      data: client
    });

  } catch (error) {
    console.error('Create client error:', error);
    res.status(500).json({
      message: 'Erreur lors de la création du client',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update client
// @route   PUT /api/clients/:id
// @access  Private (admin, manager)
exports.updateClient = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    const client = await Client.findById(id);
    if (!client) {
      return res.status(404).json({ message: 'Client non trouvé' });
    }

    // Store old data for logging
    const oldData = client.toObject();

    // Update fields
    Object.keys(req.body).forEach(key => {
      if (key !== '_id' && key !== 'createdAt' && key !== 'statutHistory') {
        client[key] = req.body[key];
      }
    });

    client.updatedBy = req.user.id;
    await client.save();

    await client.populate('responsableInterne', 'nom prenom email');
    await client.populate('updatedBy', 'nom prenom email');

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'client',
      entityId: client._id,
      changes: {
        before: oldData,
        after: client.toObject(),
        fields: Object.keys(req.body)
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Client mis à jour avec succès',
      data: client
    });

  } catch (error) {
    console.error('Update client error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du client',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Delete client
// @route   DELETE /api/clients/:id
// @access  Private (admin only)
exports.deleteClient = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    // Check if client has related data
    const companiesCount = await Company.countDocuments({ clientId: id });
    const invoicesCount = await Invoice.countDocuments({ clientId: id });
    const documentsCount = await Document.countDocuments({ clientId: id });

    if (companiesCount > 0 || invoicesCount > 0 || documentsCount > 0) {
      return res.status(400).json({
        message: 'Impossible de supprimer ce client car il a des données associées',
        details: {
          companies: companiesCount,
          invoices: invoicesCount,
          documents: documentsCount
        }
      });
    }

    const client = await Client.findByIdAndDelete(id);

    if (!client) {
      return res.status(404).json({ message: 'Client non trouvé' });
    }

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DELETE',
      entityType: 'client',
      entityId: id,
      changes: { deleted: client.toObject() },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Client supprimé avec succès'
    });

  } catch (error) {
    console.error('Delete client error:', error);
    res.status(500).json({
      message: 'Erreur lors de la suppression du client',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update client status (Kanban drag & drop)
// @route   PATCH /api/clients/:id/status
// @access  Private (all roles)
exports.updateClientStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { statut, notes } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    const client = await Client.findById(id);
    if (!client) {
      return res.status(404).json({ message: 'Client non trouvé' });
    }

    const oldStatus = client.statut;

    // Use the model method to update status with history
    await client.updateStatus(statut, req.user.id, notes);

    await client.populate('statutHistory.changedBy', 'nom prenom email');

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'STATUS_CHANGE',
      entityType: 'client',
      entityId: client._id,
      changes: {
        from: oldStatus,
        to: statut,
        notes
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    // Check if this status change should trigger other actions
    if (statut === 'Société créée') {
      // Maybe create a welcome task or reminder
      console.log('Client reached "Société créée" status:', client._id);
    }

    if (statut === 'Paiement reçu') {
      // Maybe update related invoices
      console.log('Payment received for client:', client._id);
    }

    res.json({
      success: true,
      message: 'Statut mis à jour avec succès',
      data: {
        _id: client._id,
        statut: client.statut,
        statutHistory: client.statutHistory.slice(-5) // Last 5 changes
      }
    });

  } catch (error) {
    console.error('Update status error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du statut',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Bulk delete clients
// @route   POST /api/clients/bulk/delete
// @access  Private (admin only)
exports.bulkDelete = async (req, res) => {
  try {
    const { ids } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: 'Liste d\'IDs invalide' });
    }

    // Check each client for related data
    const clientsWithData = [];
    const validIds = [];

    for (const id of ids) {
      if (!mongoose.Types.ObjectId.isValid(id)) continue;

      const companiesCount = await Company.countDocuments({ clientId: id });
      const invoicesCount = await Invoice.countDocuments({ clientId: id });
      const documentsCount = await Document.countDocuments({ clientId: id });

      if (companiesCount > 0 || invoicesCount > 0 || documentsCount > 0) {
        const client = await Client.findById(id).select('nomContact prenomContact email');
        clientsWithData.push({
          id,
          client,
          counts: { companies: companiesCount, invoices: invoicesCount, documents: documentsCount }
        });
      } else {
        validIds.push(id);
      }
    }

    // Delete valid clients
    if (validIds.length > 0) {
      await Client.deleteMany({ _id: { $in: validIds } });
    }

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DELETE',
      entityType: 'client',
      metadata: { deleted: validIds.length, skipped: clientsWithData.length },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: `${validIds.length} clients supprimés`,
      skipped: clientsWithData
    });

  } catch (error) {
    console.error('Bulk delete error:', error);
    res.status(500).json({
      message: 'Erreur lors de la suppression multiple',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Bulk update status
// @route   POST /api/clients/bulk/status
// @access  Private (admin, manager)
exports.bulkUpdateStatus = async (req, res) => {
  try {
    const { ids, statut, notes } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: 'Liste d\'IDs invalide' });
    }

    const results = {
      success: [],
      failed: []
    };

    for (const id of ids) {
      try {
        const client = await Client.findById(id);
        if (client) {
          await client.updateStatus(statut, req.user.id, notes);
          results.success.push(id);
        } else {
          results.failed.push({ id, reason: 'Client non trouvé' });
        }
      } catch (error) {
        results.failed.push({ id, reason: error.message });
      }
    }

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'client',
      metadata: { bulk: true, statut, success: results.success.length },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: `${results.success.length} clients mis à jour`,
      results
    });

  } catch (error) {
    console.error('Bulk update error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour multiple',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Export clients to CSV
// @route   GET /api/clients/export/csv
// @access  Private (admin, manager)
exports.exportClients = async (req, res) => {
  try {
    const clients = await Client.find({})
      .populate('responsableInterne', 'nom prenom email')
      .lean();

    // Create CSV header
    const fields = [
      'Type',
      'Nom Société',
      'Nom Contact',
      'Prénom Contact',
      'Email',
      'Téléphone',
      'Pays',
      'Source',
      'Responsable',
      'Statut',
      'Déjà HK',
      'Créé le',
      'Notes'
    ];

    let csv = fields.join(',') + '\n';

    // Add data rows
    clients.forEach(client => {
      const row = [
        `"${client.type || ''}"`,
        `"${client.nomSociete || ''}"`,
        `"${client.nomContact || ''}"`,
        `"${client.prenomContact || ''}"`,
        `"${client.email || ''}"`,
        `"${client.telephone || ''}"`,
        `"${client.pays || ''}"`,
        `"${client.source || ''}"`,
        `"${client.responsableInterne ? client.responsableInterne.nom + ' ' + client.responsableInterne.prenom : ''}"`,
        `"${client.statut || ''}"`,
        client.dejaSocieteHK ? '"Oui"' : '"Non"',
        `"${new Date(client.createdAt).toLocaleDateString('fr-FR')}"`,
        `"${(client.notesInternes || '').replace(/"/g, '""')}"`
      ];
      csv += row.join(',') + '\n';
    });

    // Log export
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'EXPORT',
      entityType: 'client',
      metadata: { format: 'csv', count: clients.length },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=clients.csv');
    res.send(csv);

  } catch (error) {
    console.error('Export error:', error);
    res.status(500).json({
      message: 'Erreur lors de l\'export',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Advanced search
// @route   GET /api/clients/search/advanced
// @access  Private (all roles)
exports.advancedSearch = async (req, res) => {
  try {
    const {
      nom,
      prenom,
      email,
      telephone,
      pays,
      type,
      source,
      statut,
      responsable,
      dejaSocieteHK,
      dateDebut,
      dateFin,
      hasNotes
    } = req.query;

    const filter = {};

    if (nom) filter.nomContact = { $regex: nom, $options: 'i' };
    if (prenom) filter.prenomContact = { $regex: prenom, $options: 'i' };
    if (email) filter.email = { $regex: email, $options: 'i' };
    if (telephone) filter.telephone = { $regex: telephone, $options: 'i' };
    if (pays) filter.pays = pays;
    if (type) filter.type = type;
    if (source) filter.source = source;
    if (statut) filter.statut = statut;
    if (responsable) filter.responsableInterne = responsable;
    if (dejaSocieteHK !== undefined) filter.dejaSocieteHK = dejaSocieteHK === 'true';
    
    if (hasNotes === 'true') {
      filter.notesInternes = { $exists: true, $ne: '' };
    } else if (hasNotes === 'false') {
      filter.notesInternes = { $in: ['', null] };
    }

    if (dateDebut || dateFin) {
      filter.createdAt = {};
      if (dateDebut) filter.createdAt.$gte = new Date(dateDebut);
      if (dateFin) filter.createdAt.$lte = new Date(dateFin);
    }

    const clients = await Client.find(filter)
      .populate('responsableInterne', 'nom prenom email')
      .limit(100);

    // Log search
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'client',
      metadata: { search: filter, results: clients.length },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      count: clients.length,
      data: clients
    });

  } catch (error) {
    console.error('Advanced search error:', error);
    res.status(500).json({
      message: 'Erreur lors de la recherche avancée',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get statistics by status (for Kanban)
// @route   GET /api/clients/stats/by-status
// @access  Private (all roles)
exports.getStatsByStatus = async (req, res) => {
  try {
    const stats = await Client.aggregate([
      {
        $group: {
          _id: '$statut',
          count: { $sum: 1 }
        }
      },
      {
        $sort: { _id: 1 }
      }
    ]);

    // Ensure all statuses are represented
    const allStatuses = [
      'Nouveau lead',
      'Contacter',
      'Intéressé',
      'En attente documents',
      'Paiement reçu',
      'Société créée',
      'Dossier clos',
      'Renouvellement à venir'
    ];

    const result = allStatuses.map(status => {
      const found = stats.find(s => s._id === status);
      return {
        status,
        count: found ? found.count : 0
      };
    });

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Stats by status error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get statistics by source
// @route   GET /api/clients/stats/by-source
// @access  Private (all roles)
exports.getStatsBySource = async (req, res) => {
  try {
    const stats = await Client.aggregate([
      {
        $group: {
          _id: '$source',
          count: { $sum: 1 }
        }
      },
      {
        $sort: { count: -1 }
      }
    ]);

    res.json({
      success: true,
      data: stats
    });

  } catch (error) {
    console.error('Stats by source error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Assign responsable to client
// @route   PATCH /api/clients/:id/assign
// @access  Private (admin, manager)
exports.assignResponsable = async (req, res) => {
  try {
    const { id } = req.params;
    const { responsableId } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(responsableId)) {
      return res.status(400).json({ message: 'ID invalide' });
    }

    const client = await Client.findById(id);
    if (!client) {
      return res.status(404).json({ message: 'Client non trouvé' });
    }

    const oldResponsable = client.responsableInterne;
    client.responsableInterne = responsableId;
    client.updatedBy = req.user.id;
    await client.save();

    await client.populate('responsableInterne', 'nom prenom email');

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'client',
      entityId: client._id,
      changes: {
        field: 'responsableInterne',
        from: oldResponsable,
        to: responsableId
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Responsable assigné avec succès',
      data: {
        _id: client._id,
        responsableInterne: client.responsableInterne
      }
    });

  } catch (error) {
    console.error('Assign responsable error:', error);
    res.status(500).json({
      message: 'Erreur lors de l\'assignation du responsable',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Add note to client
// @route   POST /api/clients/:id/notes
// @access  Private (all roles)
exports.addNote = async (req, res) => {
  try {
    const { id } = req.params;
    const { note } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    const client = await Client.findById(id);
    if (!client) {
      return res.status(404).json({ message: 'Client non trouvé' });
    }

    const newNote = {
      text: note,
      createdBy: req.user.id,
      createdAt: new Date()
    };

    client.notesInternes = client.notesInternes 
      ? `${client.notesInternes}\n\n[${new Date().toLocaleString('fr-FR')}] ${req.user.nom} ${req.user.prenom}: ${note}`
      : `[${new Date().toLocaleString('fr-FR')}] ${req.user.nom} ${req.user.prenom}: ${note}`;
    
    client.updatedBy = req.user.id;
    await client.save();

    // Log activity
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'client',
      entityId: client._id,
      changes: { field: 'notes', note },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Note ajoutée avec succès',
      data: {
        notes: client.notesInternes
      }
    });

  } catch (error) {
    console.error('Add note error:', error);
    res.status(500).json({
      message: 'Erreur lors de l\'ajout de la note',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get client status history
// @route   GET /api/clients/:id/status-history
// @access  Private (all roles)
exports.getStatusHistory = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    const client = await Client.findById(id)
      .select('statutHistory')
      .populate('statutHistory.changedBy', 'nom prenom email');

    if (!client) {
      return res.status(404).json({ message: 'Client non trouvé' });
    }

    res.json({
      success: true,
      data: client.statutHistory.sort((a, b) => b.changedAt - a.changedAt)
    });

  } catch (error) {
    console.error('Get status history error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération de l\'historique',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};