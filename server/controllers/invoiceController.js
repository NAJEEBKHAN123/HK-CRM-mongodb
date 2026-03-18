// controllers/invoiceController.js
const Invoice = require('../models/Invoice');
const Client = require('../models/Client');
const Company = require('../models/Company');
const Reminder = require('../models/Reminder');
const { logActivity } = require('../utils/logger');
const mongoose = require('mongoose');

// @desc    Get all invoices with filtering
// @route   GET /api/invoices
// @access  Private
exports.getInvoices = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      statutPaiement,
      clientId,
      companyId,
      devise,
      abonnementAnnuel,
      startDate,
      endDate,
      search,
      sortBy = 'dateFacture',
      sortOrder = 'desc'
    } = req.query;

    const filter = {};

    if (statutPaiement) filter.statutPaiement = statutPaiement;
    if (clientId) filter.clientId = clientId;
    if (companyId) filter.companyId = companyId;
    if (devise) filter.devise = devise;
    if (abonnementAnnuel !== undefined) filter.abonnementAnnuel = abonnementAnnuel === 'true';

    if (startDate || endDate) {
      filter.dateFacture = {};
      if (startDate) filter.dateFacture.$gte = new Date(startDate);
      if (endDate) filter.dateFacture.$lte = new Date(endDate);
    }

    if (search) {
      filter.$or = [
        { invoiceNumber: { $regex: search, $options: 'i' } },
        { 'clientId.nomContact': { $regex: search, $options: 'i' } },
        { 'clientId.prenomContact': { $regex: search, $options: 'i' } }
      ];
    }

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    const sort = {};
    sort[sortBy] = sortOrder === 'desc' ? -1 : 1;

    const invoices = await Invoice.find(filter)
      .populate('clientId', 'nomContact prenomContact email telephone')
      .populate('companyId', 'nomSociete companyNumber')
      .populate('createdBy', 'nom prenom')
      .populate('payments.receivedBy', 'nom prenom')
      .sort(sort)
      .skip(skip)
      .limit(limitNum);

    const total = await Invoice.countDocuments(filter);

    // Calculate totals
    const totals = await Invoice.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalMontant: { $sum: '$montantFacture' },
          totalPaye: {
            $sum: {
              $cond: [
                { $eq: ['$statutPaiement', 'Payé'] },
                '$montantFacture',
                0
              ]
            }
          },
          totalEnAttente: {
            $sum: {
              $cond: [
                { $eq: ['$statutPaiement', 'En attente'] },
                '$montantFacture',
                0
              ]
            }
          }
        }
      }
    ]);

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'invoice',
      metadata: { filter, page: pageNum },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      data: invoices,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      },
      totals: totals[0] || {
        totalMontant: 0,
        totalPaye: 0,
        totalEnAttente: 0
      }
    });

  } catch (error) {
    console.error('Get invoices error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des factures',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get single invoice by ID
// @route   GET /api/invoices/:id
// @access  Private
exports.getInvoiceById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID facture invalide' });
    }

    const invoice = await Invoice.findById(id)
      .populate('clientId')
      .populate('companyId')
      .populate('createdBy', 'nom prenom email')
      .populate('updatedBy', 'nom prenom email')
      .populate('payments.receivedBy', 'nom prenom email');

    if (!invoice) {
      return res.status(404).json({ message: 'Facture non trouvée' });
    }

    // Get client info
    const client = await Client.findById(invoice.clientId)
      .select('nomContact prenomContact email telephone');

    // Get related reminders
    const reminders = await Reminder.find({
      invoiceId: id,
      status: 'pending'
    });

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'invoice',
      entityId: invoice._id,
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      data: {
        invoice,
        client,
        reminders,
        montantRestant: invoice.montantRestant,
        statusColor: invoice.statusColor
      }
    });

  } catch (error) {
    console.error('Get invoice by ID error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération de la facture',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Create new invoice
// @route   POST /api/invoices
// @access  Private (admin, manager)
exports.createInvoice = async (req, res) => {
  try {
    const { clientId, companyId, abonnementAnnuel, prochaineEcheance } = req.body;

    // Check if client exists
    const client = await Client.findById(clientId);
    if (!client) {
      return res.status(404).json({ message: 'Client non trouvé' });
    }

    // Check if company exists if provided
    if (companyId) {
      const company = await Company.findById(companyId);
      if (!company) {
        return res.status(404).json({ message: 'Société non trouvée' });
      }
    }

    const invoiceData = {
      ...req.body,
      createdBy: req.user.id,
      updatedBy: req.user.id
    };

    const invoice = new Invoice(invoiceData);
    await invoice.save();

    await invoice.populate('clientId', 'nomContact prenomContact email');
    await invoice.populate('companyId', 'nomSociete');

    // If this is a subscription and payment is pending, create a reminder
    if (abonnementAnnuel && prochaineEcheance && req.body.statutPaiement === 'En attente') {
      await Reminder.create({
        type: 'payment_due',
        clientId,
        companyId,
        invoiceId: invoice._id,
        title: `Paiement dû - Facture ${invoice.invoiceNumber}`,
        description: `Paiement de ${invoice.montantFacture} ${invoice.devise} dû`,
        dueDate: prochaineEcheance,
        reminderDate: new Date(prochaineEcheance.getTime() - (7 * 24 * 60 * 60 * 1000)), // 7 days before
        daysBeforeExpiry: 7,
        createdBy: req.user.id
      });
    }

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'CREATE',
      entityType: 'invoice',
      entityId: invoice._id,
      changes: { after: invoiceData },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.status(201).json({
      success: true,
      message: 'Facture créée avec succès',
      data: invoice
    });

  } catch (error) {
    console.error('Create invoice error:', error);
    res.status(500).json({
      message: 'Erreur lors de la création de la facture',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update invoice
// @route   PUT /api/invoices/:id
// @access  Private (admin, manager)
exports.updateInvoice = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID facture invalide' });
    }

    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return res.status(404).json({ message: 'Facture non trouvée' });
    }

    const oldData = invoice.toObject();

    // Update fields
    Object.keys(req.body).forEach(key => {
      if (key !== '_id' && key !== 'createdAt' && key !== 'invoiceNumber' && key !== 'payments') {
        invoice[key] = req.body[key];
      }
    });

    invoice.updatedBy = req.user.id;
    await invoice.save();

    await invoice.populate('clientId', 'nomContact prenomContact email');
    await invoice.populate('companyId', 'nomSociete');

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'invoice',
      entityId: invoice._id,
      changes: {
        before: oldData,
        after: invoice.toObject(),
        fields: Object.keys(req.body)
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Facture mise à jour avec succès',
      data: invoice
    });

  } catch (error) {
    console.error('Update invoice error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour de la facture',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Delete invoice
// @route   DELETE /api/invoices/:id
// @access  Private (admin only)
exports.deleteInvoice = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID facture invalide' });
    }

    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return res.status(404).json({ message: 'Facture non trouvée' });
    }

    // Delete related reminders
    await Reminder.deleteMany({ invoiceId: id });

    await Invoice.findByIdAndDelete(id);

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DELETE',
      entityType: 'invoice',
      entityId: id,
      changes: { deleted: invoice.toObject() },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Facture supprimée avec succès'
    });

  } catch (error) {
    console.error('Delete invoice error:', error);
    res.status(500).json({
      message: 'Erreur lors de la suppression de la facture',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Add payment to invoice
// @route   POST /api/invoices/:id/payments
// @access  Private (admin, manager)
exports.addPayment = async (req, res) => {
  try {
    const { id } = req.params;
    const { amount, method, reference, date } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID facture invalide' });
    }

    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return res.status(404).json({ message: 'Facture non trouvée' });
    }

    // Check if payment exceeds remaining amount
    const remainingAmount = invoice.montantRestant;
    if (amount > remainingAmount) {
      return res.status(400).json({ 
        message: `Le montant dépasse le montant restant (${remainingAmount} ${invoice.devise})` 
      });
    }

    // Add payment
    invoice.payments.push({
      amount,
      method,
      reference,
      date: date || new Date(),
      receivedBy: req.user.id
    });

    // Update payment status based on total paid
    const totalPaid = invoice.payments.reduce((sum, p) => sum + p.amount, 0);
    
    if (totalPaid >= invoice.montantFacture) {
      invoice.statutPaiement = 'Payé';
      invoice.datePaiement = new Date();
    } else if (totalPaid > 0) {
      invoice.statutPaiement = 'Partiel';
    }

    invoice.updatedBy = req.user.id;
    await invoice.save();

    // If fully paid, mark related reminders as completed
    if (invoice.statutPaiement === 'Payé') {
      await Reminder.updateMany(
        { invoiceId: id, status: 'pending' },
        { status: 'completed', acknowledgedBy: req.user.id, acknowledgedAt: new Date() }
      );
    }

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'invoice',
      entityId: invoice._id,
      changes: {
        action: 'payment_added',
        amount,
        method,
        newStatus: invoice.statutPaiement
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Paiement ajouté avec succès',
      data: {
        invoice: {
          _id: invoice._id,
          invoiceNumber: invoice.invoiceNumber,
          montantFacture: invoice.montantFacture,
          statutPaiement: invoice.statutPaiement,
          montantRestant: invoice.montantRestant,
          payments: invoice.payments
        }
      }
    });

  } catch (error) {
    console.error('Add payment error:', error);
    res.status(500).json({
      message: 'Erreur lors de l\'ajout du paiement',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get invoice payments
// @route   GET /api/invoices/:id/payments
// @access  Private
exports.getPayments = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID facture invalide' });
    }

    const invoice = await Invoice.findById(id)
      .select('payments invoiceNumber montantFacture')
      .populate('payments.receivedBy', 'nom prenom email');

    if (!invoice) {
      return res.status(404).json({ message: 'Facture non trouvée' });
    }

    res.json({
      success: true,
      data: {
        invoiceNumber: invoice.invoiceNumber,
        montantFacture: invoice.montantFacture,
        totalPaid: invoice.payments.reduce((sum, p) => sum + p.amount, 0),
        payments: invoice.payments.sort((a, b) => b.date - a.date)
      }
    });

  } catch (error) {
    console.error('Get payments error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des paiements',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Delete payment
// @route   DELETE /api/invoices/:id/payments/:paymentId
// @access  Private (admin only)
exports.deletePayment = async (req, res) => {
  try {
    const { id, paymentId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(paymentId)) {
      return res.status(400).json({ message: 'ID invalide' });
    }

    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return res.status(404).json({ message: 'Facture non trouvée' });
    }

    // Find and remove payment
    const paymentIndex = invoice.payments.findIndex(p => p._id.toString() === paymentId);
    if (paymentIndex === -1) {
      return res.status(404).json({ message: 'Paiement non trouvé' });
    }

    const removedPayment = invoice.payments[paymentIndex];
    invoice.payments.splice(paymentIndex, 1);

    // Update payment status
    const totalPaid = invoice.payments.reduce((sum, p) => sum + p.amount, 0);
    
    if (totalPaid === 0) {
      invoice.statutPaiement = 'En attente';
      invoice.datePaiement = null;
    } else if (totalPaid < invoice.montantFacture) {
      invoice.statutPaiement = 'Partiel';
    } else {
      invoice.statutPaiement = 'Payé';
    }

    invoice.updatedBy = req.user.id;
    await invoice.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DELETE',
      entityType: 'invoice',
      entityId: invoice._id,
      changes: {
        action: 'payment_deleted',
        amount: removedPayment.amount,
        method: removedPayment.method
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Paiement supprimé avec succès',
      data: {
        statutPaiement: invoice.statutPaiement,
        montantRestant: invoice.montantRestant
      }
    });

  } catch (error) {
    console.error('Delete payment error:', error);
    res.status(500).json({
      message: 'Erreur lors de la suppression du paiement',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update payment status
// @route   PATCH /api/invoices/:id/status
// @access  Private (admin, manager)
exports.updatePaymentStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { statutPaiement } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID facture invalide' });
    }

    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return res.status(404).json({ message: 'Facture non trouvée' });
    }

    const oldStatus = invoice.statutPaiement;
    invoice.statutPaiement = statutPaiement;
    
    if (statutPaiement === 'Payé' && oldStatus !== 'Payé') {
      invoice.datePaiement = new Date();
    } else if (statutPaiement !== 'Payé') {
      invoice.datePaiement = null;
    }

    invoice.updatedBy = req.user.id;
    await invoice.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'invoice',
      entityId: invoice._id,
      changes: {
        field: 'statutPaiement',
        from: oldStatus,
        to: statutPaiement
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Statut de paiement mis à jour',
      data: {
        _id: invoice._id,
        statutPaiement: invoice.statutPaiement,
        datePaiement: invoice.datePaiement
      }
    });

  } catch (error) {
    console.error('Update payment status error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du statut',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get invoices by client
// @route   GET /api/invoices/client/:clientId
// @access  Private
exports.getInvoicesByClient = async (req, res) => {
  try {
    const { clientId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(clientId)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    const invoices = await Invoice.find({ clientId })
      .populate('companyId', 'nomSociete companyNumber')
      .sort({ dateFacture: -1 });

    // Calculate totals
    const totals = invoices.reduce((acc, inv) => {
      acc.total += inv.montantFacture;
      if (inv.statutPaiement === 'Payé') acc.paid += inv.montantFacture;
      if (inv.statutPaiement === 'En attente') acc.pending += inv.montantFacture;
      if (inv.statutPaiement === 'Partiel') acc.partial += inv.montantFacture;
      return acc;
    }, { total: 0, paid: 0, pending: 0, partial: 0 });

    res.json({
      success: true,
      data: invoices,
      totals
    });

  } catch (error) {
    console.error('Get invoices by client error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des factures',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get invoices by company
// @route   GET /api/invoices/company/:companyId
// @access  Private
exports.getInvoicesByCompany = async (req, res) => {
  try {
    const { companyId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(companyId)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const invoices = await Invoice.find({ companyId })
      .populate('clientId', 'nomContact prenomContact')
      .sort({ dateFacture: -1 });

    res.json({
      success: true,
      data: invoices
    });

  } catch (error) {
    console.error('Get invoices by company error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des factures',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get upcoming invoices (next 30 days)
// @route   GET /api/invoices/status/upcoming
// @access  Private
exports.getUpcomingInvoices = async (req, res) => {
  try {
    const { days = 30 } = req.query;
    const now = new Date();
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + parseInt(days));

    const invoices = await Invoice.find({
      prochaineEcheance: {
        $gte: now,
        $lte: futureDate
      },
      statutPaiement: { $in: ['En attente', 'Partiel'] }
    })
      .populate('clientId', 'nomContact prenomContact email telephone')
      .populate('companyId', 'nomSociete')
      .sort({ prochaineEcheance: 1 });

    const totalDue = invoices.reduce((sum, inv) => sum + inv.montantRestant, 0);

    res.json({
      success: true,
      data: invoices,
      totalDue,
      count: invoices.length
    });

  } catch (error) {
    console.error('Get upcoming invoices error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des factures à venir',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get overdue invoices
// @route   GET /api/invoices/status/overdue
// @access  Private
exports.getOverdueInvoices = async (req, res) => {
  try {
    const now = new Date();

    const invoices = await Invoice.find({
      prochaineEcheance: { $lt: now },
      statutPaiement: { $in: ['En attente', 'Partiel'] }
    })
      .populate('clientId', 'nomContact prenomContact email telephone')
      .populate('companyId', 'nomSociete')
      .sort({ prochaineEcheance: 1 });

    const totalOverdue = invoices.reduce((sum, inv) => sum + inv.montantRestant, 0);

    res.json({
      success: true,
      data: invoices,
      totalOverdue,
      count: invoices.length
    });

  } catch (error) {
    console.error('Get overdue invoices error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des factures en retard',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get unpaid invoices
// @route   GET /api/invoices/status/unpaid
// @access  Private
exports.getUnpaidInvoices = async (req, res) => {
  try {
    const invoices = await Invoice.find({
      statutPaiement: { $in: ['En attente', 'Partiel'] }
    })
      .populate('clientId', 'nomContact prenomContact email')
      .populate('companyId', 'nomSociete')
      .sort({ dateFacture: 1 });

    const totalUnpaid = invoices.reduce((sum, inv) => sum + inv.montantRestant, 0);

    res.json({
      success: true,
      data: invoices,
      totalUnpaid,
      count: invoices.length
    });

  } catch (error) {
    console.error('Get unpaid invoices error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des factures impayées',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get invoice statistics summary
// @route   GET /api/invoices/stats/summary
// @access  Private
exports.getInvoiceStats = async (req, res) => {
  try {
    const now = new Date();
    const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const firstDayOfYear = new Date(now.getFullYear(), 0, 1);

    const stats = await Invoice.aggregate([
      {
        $facet: {
          // Overall stats
          overall: [
            {
              $group: {
                _id: null,
                totalInvoices: { $sum: 1 },
                totalAmount: { $sum: '$montantFacture' },
                totalPaid: {
                  $sum: {
                    $cond: [
                      { $eq: ['$statutPaiement', 'Payé'] },
                      '$montantFacture',
                      0
                    ]
                  }
                },
                totalPending: {
                  $sum: {
                    $cond: [
                      { $eq: ['$statutPaiement', 'En attente'] },
                      '$montantFacture',
                      0
                    ]
                  }
                },
                totalPartial: {
                  $sum: {
                    $cond: [
                      { $eq: ['$statutPaiement', 'Partiel'] },
                      '$montantFacture',
                      0
                    ]
                  }
                }
              }
            }
          ],
          // This month stats
          thisMonth: [
            {
              $match: {
                dateFacture: { $gte: firstDayOfMonth }
              }
            },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                amount: { $sum: '$montantFacture' }
              }
            }
          ],
          // This year stats
          thisYear: [
            {
              $match: {
                dateFacture: { $gte: firstDayOfYear }
              }
            },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                amount: { $sum: '$montantFacture' }
              }
            }
          ],
          // By status
          byStatus: [
            {
              $group: {
                _id: '$statutPaiement',
                count: { $sum: 1 },
                amount: { $sum: '$montantFacture' }
              }
            }
          ],
          // By currency
          byCurrency: [
            {
              $group: {
                _id: '$devise',
                count: { $sum: 1 },
                amount: { $sum: '$montantFacture' }
              }
            }
          ]
        }
      }
    ]);

    res.json({
      success: true,
      data: {
        overall: stats[0].overall[0] || {
          totalInvoices: 0,
          totalAmount: 0,
          totalPaid: 0,
          totalPending: 0,
          totalPartial: 0
        },
        thisMonth: stats[0].thisMonth[0] || { count: 0, amount: 0 },
        thisYear: stats[0].thisYear[0] || { count: 0, amount: 0 },
        byStatus: stats[0].byStatus,
        byCurrency: stats[0].byCurrency
      }
    });

  } catch (error) {
    console.error('Get invoice stats error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get monthly statistics
// @route   GET /api/invoices/stats/monthly/:year?
// @access  Private
exports.getMonthlyStats = async (req, res) => {
  try {
    const year = parseInt(req.params.year) || new Date().getFullYear();

    const startDate = new Date(year, 0, 1);
    const endDate = new Date(year, 11, 31);

    const monthlyStats = await Invoice.aggregate([
      {
        $match: {
          dateFacture: { $gte: startDate, $lte: endDate }
        }
      },
      {
        $group: {
          _id: { $month: '$dateFacture' },
          count: { $sum: 1 },
          totalAmount: { $sum: '$montantFacture' },
          paidAmount: {
            $sum: {
              $cond: [
                { $eq: ['$statutPaiement', 'Payé'] },
                '$montantFacture',
                0
              ]
            }
          },
          pendingAmount: {
            $sum: {
              $cond: [
                { $eq: ['$statutPaiement', 'En attente'] },
                '$montantFacture',
                0
              ]
            }
          }
        }
      },
      { $sort: { _id: 1 } }
    ]);

    // Create array with all months
    const months = [
      'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
      'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'
    ];

    const result = months.map((month, index) => {
      const stats = monthlyStats.find(s => s._id === index + 1);
      return {
        month,
        monthNumber: index + 1,
        count: stats?.count || 0,
        totalAmount: stats?.totalAmount || 0,
        paidAmount: stats?.paidAmount || 0,
        pendingAmount: stats?.pendingAmount || 0
      };
    });

    res.json({
      success: true,
      year,
      data: result
    });

  } catch (error) {
    console.error('Get monthly stats error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques mensuelles',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get statistics by client
// @route   GET /api/invoices/stats/by-client
// @access  Private
exports.getStatsByClient = async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    const stats = await Invoice.aggregate([
      {
        $group: {
          _id: '$clientId',
          totalInvoices: { $sum: 1 },
          totalAmount: { $sum: '$montantFacture' },
          paidAmount: {
            $sum: {
              $cond: [
                { $eq: ['$statutPaiement', 'Payé'] },
                '$montantFacture',
                0
              ]
            }
          },
          pendingAmount: {
            $sum: {
              $cond: [
                { $eq: ['$statutPaiement', 'En attente'] },
                '$montantFacture',
                0
              ]
            }
          },
          lastInvoice: { $max: '$dateFacture' }
        }
      },
      { $sort: { totalAmount: -1 } },
      { $limit: parseInt(limit) }
    ]);

    // Populate client info
    await Client.populate(stats, {
      path: '_id',
      select: 'nomContact prenomContact email'
    });

    const result = stats.map(s => ({
      client: s._id,
      totalInvoices: s.totalInvoices,
      totalAmount: s.totalAmount,
      paidAmount: s.paidAmount,
      pendingAmount: s.pendingAmount,
      lastInvoice: s.lastInvoice
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Get stats by client error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques par client',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Export invoices to CSV
// @route   GET /api/invoices/export/csv
// @access  Private (admin, manager)
exports.exportInvoices = async (req, res) => {
  try {
    const invoices = await Invoice.find({})
      .populate('clientId', 'nomContact prenomContact email')
      .populate('companyId', 'nomSociete')
      .lean();

    // Create CSV header
    const fields = [
      'Numéro Facture',
      'Client',
      'Société',
      'Montant',
      'Devise',
      'Statut Paiement',
      'Date Facture',
      'Date Paiement',
      'Abonnement Annuel',
      'Prochaine Échéance',
      'Montant Payé',
      'Montant Restant'
    ];

    let csv = fields.join(',') + '\n';

    invoices.forEach(inv => {
      const totalPaid = inv.payments.reduce((sum, p) => sum + p.amount, 0);
      
      const row = [
        `"${inv.invoiceNumber || ''}"`,
        `"${inv.clientId ? inv.clientId.nomContact + ' ' + inv.clientId.prenomContact : ''}"`,
        `"${inv.companyId ? inv.companyId.nomSociete : ''}"`,
        inv.montantFacture,
        `"${inv.devise || ''}"`,
        `"${inv.statutPaiement || ''}"`,
        `"${inv.dateFacture ? new Date(inv.dateFacture).toLocaleDateString('fr-FR') : ''}"`,
        `"${inv.datePaiement ? new Date(inv.datePaiement).toLocaleDateString('fr-FR') : ''}"`,
        inv.abonnementAnnuel ? 'Oui' : 'Non',
        `"${inv.prochaineEcheance ? new Date(inv.prochaineEcheance).toLocaleDateString('fr-FR') : ''}"`,
        totalPaid,
        inv.montantFacture - totalPaid
      ];
      csv += row.join(',') + '\n';
    });

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'EXPORT',
      entityType: 'invoice',
      metadata: { format: 'csv', count: invoices.length },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=invoices.csv');
    res.send(csv);

  } catch (error) {
    console.error('Export error:', error);
    res.status(500).json({
      message: 'Erreur lors de l\'export',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Advanced search for invoices
// @route   GET /api/invoices/search/advanced
// @access  Private
exports.advancedSearch = async (req, res) => {
  try {
    const {
      invoiceNumber,
      clientNom,
      companyNom,
      minAmount,
      maxAmount,
      devise,
      statutPaiement,
      dateDebut,
      dateFin,
      echeanceDebut,
      echeanceFin,
      abonnementAnnuel
    } = req.query;

    const filter = {};

    if (invoiceNumber) filter.invoiceNumber = { $regex: invoiceNumber, $options: 'i' };
    if (devise) filter.devise = devise;
    if (statutPaiement) filter.statutPaiement = statutPaiement;
    if (abonnementAnnuel !== undefined) filter.abonnementAnnuel = abonnementAnnuel === 'true';

    if (minAmount || maxAmount) {
      filter.montantFacture = {};
      if (minAmount) filter.montantFacture.$gte = parseFloat(minAmount);
      if (maxAmount) filter.montantFacture.$lte = parseFloat(maxAmount);
    }

    if (dateDebut || dateFin) {
      filter.dateFacture = {};
      if (dateDebut) filter.dateFacture.$gte = new Date(dateDebut);
      if (dateFin) filter.dateFacture.$lte = new Date(dateFin);
    }

    if (echeanceDebut || echeanceFin) {
      filter.prochaineEcheance = {};
      if (echeanceDebut) filter.prochaineEcheance.$gte = new Date(echeanceDebut);
      if (echeanceFin) filter.prochaineEcheance.$lte = new Date(echeanceFin);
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

    // If searching by company name
    if (companyNom) {
      const companies = await Company.find({
        nomSociete: { $regex: companyNom, $options: 'i' }
      }).select('_id');
      
      filter.companyId = { $in: companies.map(c => c._id) };
    }

    const invoices = await Invoice.find(filter)
      .populate('clientId', 'nomContact prenomContact email')
      .populate('companyId', 'nomSociete')
      .limit(100);

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'invoice',
      metadata: { search: filter, results: invoices.length },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      count: invoices.length,
      data: invoices
    });

  } catch (error) {
    console.error('Advanced search error:', error);
    res.status(500).json({
      message: 'Erreur lors de la recherche avancée',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Bulk update invoice status
// @route   POST /api/invoices/bulk/status
// @access  Private (admin, manager)
exports.bulkUpdateStatus = async (req, res) => {
  try {
    const { ids, statutPaiement } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: 'Liste d\'IDs invalide' });
    }

    const results = {
      success: [],
      failed: []
    };

    for (const id of ids) {
      try {
        const invoice = await Invoice.findById(id);
        if (invoice) {
          invoice.statutPaiement = statutPaiement;
          if (statutPaiement === 'Payé') {
            invoice.datePaiement = new Date();
          }
          invoice.updatedBy = req.user.id;
          await invoice.save();
          results.success.push(id);
        } else {
          results.failed.push({ id, reason: 'Facture non trouvée' });
        }
      } catch (error) {
        results.failed.push({ id, reason: error.message });
      }
    }

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'invoice',
      metadata: {
        bulk: true,
        statutPaiement,
        success: results.success.length
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: `${results.success.length} factures mises à jour`,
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