// controllers/reminderController.js
const Reminder = require('../models/Reminder');
const Client = require('../models/Client');
const Company = require('../models/Company');
const { logActivity } = require('../utils/logger');
const { manualTrigger, updateSettings } = require('../services/reminderService');
const mongoose = require('mongoose');

// @desc    Get all reminders with filtering
// @route   GET /api/reminders
// @access  Private
exports.getReminders = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      type,
      status,
      priority,
      clientId,
      companyId,
      startDate,
      endDate,
      search,
      sortBy = 'reminderDate',
      sortOrder = 'asc'
    } = req.query;

    const filter = {};

    if (type) filter.type = type;
    if (status) filter.status = status;
    if (priority) filter.priority = priority;
    if (clientId) filter.clientId = clientId;
    if (companyId) filter.companyId = companyId;

    if (startDate || endDate) {
      filter.dueDate = {};
      if (startDate) filter.dueDate.$gte = new Date(startDate);
      if (endDate) filter.dueDate.$lte = new Date(endDate);
    }

    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } }
      ];
    }

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    const sort = {};
    sort[sortBy] = sortOrder === 'asc' ? 1 : -1;

    const reminders = await Reminder.find(filter)
      .populate('clientId', 'nomContact prenomContact email telephone')
      .populate('companyId', 'nomSociete companyNumber')
      .populate('invoiceId', 'invoiceNumber montantFacture')
      .populate('documentId', 'originalFilename')
      .populate('acknowledgedBy', 'nom prenom email')
      .populate('createdBy', 'nom prenom')
      .sort(sort)
      .skip(skip)
      .limit(limitNum);

    const total = await Reminder.countDocuments(filter);

    // Get counts by status
    const countsByStatus = await Reminder.aggregate([
      { $match: filter },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 }
        }
      }
    ]);

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'reminder',
      metadata: { filter, page: pageNum },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      data: reminders,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      },
      counts: countsByStatus.reduce((acc, curr) => {
        acc[curr._id] = curr.count;
        return acc;
      }, {})
    });

  } catch (error) {
    console.error('Get reminders error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des rappels',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get single reminder by ID
// @route   GET /api/reminders/:id
// @access  Private
exports.getReminderById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID rappel invalide' });
    }

    const reminder = await Reminder.findById(id)
      .populate('clientId')
      .populate('companyId')
      .populate('invoiceId')
      .populate('documentId')
      .populate('acknowledgedBy', 'nom prenom email')
      .populate('createdBy', 'nom prenom email');

    if (!reminder) {
      return res.status(404).json({ message: 'Rappel non trouvé' });
    }

    res.json({
      success: true,
      data: {
        ...reminder.toObject(),
        isOverdue: reminder.isOverdue,
        daysUntilDue: reminder.daysUntilDue,
        statusColor: reminder.statusColor,
        statusLabel: reminder.statusLabel
      }
    });

  } catch (error) {
    console.error('Get reminder by ID error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération du rappel',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Create new reminder
// @route   POST /api/reminders
// @access  Private (admin, manager)
exports.createReminder = async (req, res) => {
  try {
    const reminderData = {
      ...req.body,
      createdBy: req.user.id
    };

    const reminder = new Reminder(reminderData);
    await reminder.save();

    await reminder.populate('clientId', 'nomContact prenomContact email');
    await reminder.populate('companyId', 'nomSociete');

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'CREATE',
      entityType: 'reminder',
      entityId: reminder._id,
      changes: { after: reminderData },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.status(201).json({
      success: true,
      message: 'Rappel créé avec succès',
      data: reminder
    });

  } catch (error) {
    console.error('Create reminder error:', error);
    res.status(500).json({
      message: 'Erreur lors de la création du rappel',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update reminder
// @route   PUT /api/reminders/:id
// @access  Private (admin, manager)
exports.updateReminder = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID rappel invalide' });
    }

    const reminder = await Reminder.findById(id);
    if (!reminder) {
      return res.status(404).json({ message: 'Rappel non trouvé' });
    }

    const oldData = reminder.toObject();

    // Update fields
    Object.keys(req.body).forEach(key => {
      if (key !== '_id' && key !== 'createdAt') {
        reminder[key] = req.body[key];
      }
    });

    await reminder.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'reminder',
      entityId: reminder._id,
      changes: {
        before: oldData,
        after: reminder.toObject(),
        fields: Object.keys(req.body)
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Rappel mis à jour avec succès',
      data: reminder
    });

  } catch (error) {
    console.error('Update reminder error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du rappel',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Delete reminder
// @route   DELETE /api/reminders/:id
// @access  Private (admin only)
exports.deleteReminder = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID rappel invalide' });
    }

    const reminder = await Reminder.findByIdAndDelete(id);

    if (!reminder) {
      return res.status(404).json({ message: 'Rappel non trouvé' });
    }

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DELETE',
      entityType: 'reminder',
      entityId: id,
      changes: { deleted: reminder.toObject() },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Rappel supprimé avec succès'
    });

  } catch (error) {
    console.error('Delete reminder error:', error);
    res.status(500).json({
      message: 'Erreur lors de la suppression du rappel',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Acknowledge reminder
// @route   PATCH /api/reminders/:id/acknowledge
// @access  Private
exports.acknowledgeReminder = async (req, res) => {
  try {
    const { id } = req.params;
    const { notes } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID rappel invalide' });
    }

    const reminder = await Reminder.findById(id);
    if (!reminder) {
      return res.status(404).json({ message: 'Rappel non trouvé' });
    }

    reminder.status = 'acknowledged';
    reminder.acknowledgedBy = req.user.id;
    reminder.acknowledgedAt = new Date();
    reminder.acknowledgedNotes = notes;
    await reminder.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'reminder',
      entityId: reminder._id,
      changes: { status: 'acknowledged' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Rappel marqué comme vu',
      data: reminder
    });

  } catch (error) {
    console.error('Acknowledge reminder error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du rappel',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Complete reminder
// @route   PATCH /api/reminders/:id/complete
// @access  Private (admin, manager)
exports.completeReminder = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID rappel invalide' });
    }

    const reminder = await Reminder.findById(id);
    if (!reminder) {
      return res.status(404).json({ message: 'Rappel non trouvé' });
    }

    reminder.status = 'completed';
    if (!reminder.acknowledgedBy) {
      reminder.acknowledgedBy = req.user.id;
      reminder.acknowledgedAt = new Date();
    }
    await reminder.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'reminder',
      entityId: reminder._id,
      changes: { status: 'completed' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Rappel marqué comme terminé',
      data: reminder
    });

  } catch (error) {
    console.error('Complete reminder error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du rappel',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Cancel reminder
// @route   PATCH /api/reminders/:id/cancel
// @access  Private (admin, manager)
exports.cancelReminder = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID rappel invalide' });
    }

    const reminder = await Reminder.findById(id);
    if (!reminder) {
      return res.status(404).json({ message: 'Rappel non trouvé' });
    }

    reminder.status = 'cancelled';
    await reminder.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'reminder',
      entityId: reminder._id,
      changes: { status: 'cancelled' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Rappel annulé',
      data: reminder
    });

  } catch (error) {
    console.error('Cancel reminder error:', error);
    res.status(500).json({
      message: 'Erreur lors de l\'annulation du rappel',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Snooze reminder
// @route   PATCH /api/reminders/:id/snooze
// @access  Private
exports.snoozeReminder = async (req, res) => {
  try {
    const { id } = req.params;
    const { days } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID rappel invalide' });
    }

    const reminder = await Reminder.findById(id);
    if (!reminder) {
      return res.status(404).json({ message: 'Rappel non trouvé' });
    }

    // Snooze by moving reminder date
    const newReminderDate = new Date(reminder.reminderDate);
    newReminderDate.setDate(newReminderDate.getDate() + days);
    reminder.reminderDate = newReminderDate;
    reminder.status = 'pending';
    reminder.emailSent = false;
    reminder.dashboardNotified = false;
    await reminder.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'reminder',
      entityId: reminder._id,
      changes: { snoozed: days, newReminderDate },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: `Rappel reporté de ${days} jours`,
      data: reminder
    });

  } catch (error) {
    console.error('Snooze reminder error:', error);
    res.status(500).json({
      message: 'Erreur lors du report du rappel',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get reminders by type
// @route   GET /api/reminders/type/:type
// @access  Private
exports.getRemindersByType = async (req, res) => {
  try {
    const { type } = req.params;

    const reminders = await Reminder.find({ 
      type,
      status: { $in: ['pending', 'sent'] }
    })
      .populate('clientId', 'nomContact prenomContact email')
      .populate('companyId', 'nomSociete')
      .sort({ dueDate: 1 });

    res.json({
      success: true,
      data: reminders
    });

  } catch (error) {
    console.error('Get reminders by type error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des rappels',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get reminders by client
// @route   GET /api/reminders/client/:clientId
// @access  Private
exports.getRemindersByClient = async (req, res) => {
  try {
    const { clientId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(clientId)) {
      return res.status(400).json({ message: 'ID client invalide' });
    }

    const reminders = await Reminder.find({ 
      clientId,
      status: { $in: ['pending', 'sent'] }
    })
      .populate('companyId', 'nomSociete')
      .populate('invoiceId', 'invoiceNumber')
      .sort({ dueDate: 1 });

    res.json({
      success: true,
      data: reminders
    });

  } catch (error) {
    console.error('Get reminders by client error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des rappels',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get reminders by company
// @route   GET /api/reminders/company/:companyId
// @access  Private
exports.getRemindersByCompany = async (req, res) => {
  try {
    const { companyId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(companyId)) {
      return res.status(400).json({ message: 'ID société invalide' });
    }

    const reminders = await Reminder.find({ 
      companyId,
      status: { $in: ['pending', 'sent'] }
    })
      .populate('clientId', 'nomContact prenomContact')
      .sort({ dueDate: 1 });

    res.json({
      success: true,
      data: reminders
    });

  } catch (error) {
    console.error('Get reminders by company error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des rappels',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get today's reminders
// @route   GET /api/reminders/dashboard/today
// @access  Private
exports.getTodaysReminders = async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const reminders = await Reminder.find({
      reminderDate: {
        $gte: today,
        $lt: tomorrow
      },
      status: { $in: ['pending', 'sent'] }
    })
      .populate('clientId', 'nomContact prenomContact email')
      .populate('companyId', 'nomSociete')
      .sort({ priority: -1, dueDate: 1 });

    const overdue = await Reminder.find({
      dueDate: { $lt: new Date() },
      status: { $in: ['pending', 'sent'] }
    }).countDocuments();

    res.json({
      success: true,
      data: {
        today: reminders,
        count: reminders.length,
        overdue
      }
    });

  } catch (error) {
    console.error('Get today\'s reminders error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des rappels du jour',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get upcoming reminders
// @route   GET /api/reminders/upcoming/:days?
// @access  Private
exports.getUpcomingReminders = async (req, res) => {
  try {
    const days = parseInt(req.params.days) || 7;
    
    const today = new Date();
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + days);

    const reminders = await Reminder.find({
      reminderDate: {
        $gte: today,
        $lte: futureDate
      },
      status: { $in: ['pending', 'sent'] }
    })
      .populate('clientId', 'nomContact prenomContact email')
      .populate('companyId', 'nomSociete')
      .sort({ reminderDate: 1 });

    const groupedByDate = reminders.reduce((acc, reminder) => {
      const dateStr = reminder.reminderDate.toLocaleDateString('fr-FR');
      if (!acc[dateStr]) {
        acc[dateStr] = [];
      }
      acc[dateStr].push(reminder);
      return acc;
    }, {});

    res.json({
      success: true,
      data: groupedByDate,
      total: reminders.length
    });

  } catch (error) {
    console.error('Get upcoming reminders error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des rappels à venir',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get overdue reminders
// @route   GET /api/reminders/overdue
// @access  Private
exports.getOverdueReminders = async (req, res) => {
  try {
    const now = new Date();

    const reminders = await Reminder.find({
      dueDate: { $lt: now },
      status: { $in: ['pending', 'sent'] }
    })
      .populate('clientId', 'nomContact prenomContact email telephone')
      .populate('companyId', 'nomSociete')
      .sort({ dueDate: 1 });

    res.json({
      success: true,
      data: reminders,
      count: reminders.length
    });

  } catch (error) {
    console.error('Get overdue reminders error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des rappels en retard',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get reminder statistics
// @route   GET /api/reminders/stats/summary
// @access  Private
exports.getReminderStats = async (req, res) => {
  try {
    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

    const stats = await Reminder.aggregate([
      {
        $facet: {
          byStatus: [
            {
              $group: {
                _id: '$status',
                count: { $sum: 1 }
              }
            }
          ],
          byType: [
            {
              $group: {
                _id: '$type',
                count: { $sum: 1 }
              }
            }
          ],
          byPriority: [
            {
              $group: {
                _id: '$priority',
                count: { $sum: 1 }
              }
            }
          ],
          upcoming: [
            {
              $match: {
                dueDate: { $gte: now, $lte: thirtyDaysFromNow },
                status: { $in: ['pending', 'sent'] }
              }
            },
            {
              $count: 'count'
            }
          ],
          overdue: [
            {
              $match: {
                dueDate: { $lt: now },
                status: { $in: ['pending', 'sent'] }
              }
            },
            {
              $count: 'count'
            }
          ]
        }
      }
    ]);

    res.json({
      success: true,
      data: {
        byStatus: stats[0].byStatus,
        byType: stats[0].byType,
        byPriority: stats[0].byPriority,
        upcoming: stats[0].upcoming[0]?.count || 0,
        overdue: stats[0].overdue[0]?.count || 0,
        total: stats[0].byStatus.reduce((sum, s) => sum + s.count, 0)
      }
    });

  } catch (error) {
    console.error('Get reminder stats error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Bulk acknowledge reminders
// @route   POST /api/reminders/bulk/acknowledge
// @access  Private
exports.bulkAcknowledge = async (req, res) => {
  try {
    const { ids } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: 'Liste d\'IDs invalide' });
    }

    const result = await Reminder.updateMany(
      { _id: { $in: ids } },
      {
        $set: {
          status: 'acknowledged',
          acknowledgedBy: req.user.id,
          acknowledgedAt: new Date()
        }
      }
    );

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'reminder',
      metadata: { bulk: true, acknowledged: result.modifiedCount },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: `${result.modifiedCount} rappels marqués comme vus`
    });

  } catch (error) {
    console.error('Bulk acknowledge error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour multiple',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Bulk complete reminders
// @route   POST /api/reminders/bulk/complete
// @access  Private (admin, manager)
exports.bulkComplete = async (req, res) => {
  try {
    const { ids } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: 'Liste d\'IDs invalide' });
    }

    const result = await Reminder.updateMany(
      { _id: { $in: ids } },
      {
        $set: {
          status: 'completed',
          acknowledgedBy: req.user.id,
          acknowledgedAt: new Date()
        }
      }
    );

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'reminder',
      metadata: { bulk: true, completed: result.modifiedCount },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: `${result.modifiedCount} rappels marqués comme terminés`
    });

  } catch (error) {
    console.error('Bulk complete error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour multiple',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Manual trigger reminder check
// @route   POST /api/reminders/trigger/check
// @access  Private (admin only)
exports.manualTriggerCheck = async (req, res) => {
  try {
    await manualTrigger();
    
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'SYSTEM',
      entityType: 'reminder',
      metadata: { action: 'manual_trigger' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Vérification manuelle des rappels lancée'
    });

  } catch (error) {
    console.error('Manual trigger error:', error);
    res.status(500).json({
      message: 'Erreur lors du déclenchement manuel',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get default settings
// @route   GET /api/reminders/settings/defaults
// @access  Private (admin only)
exports.getDefaultSettings = async (req, res) => {
  try {
    const settings = require('../services/reminderService').settings || {
      annualReturnDays: 30,
      brRenewalDays: 30,
      serviceRenewalDays: 30,
      paymentDueDays: 7,
      documentExpiryDays: 30,
      checkInterval: '0 8 * * *',
      emailNotifications: true,
      dashboardNotifications: true
    };

    res.json({
      success: true,
      data: settings
    });

  } catch (error) {
    console.error('Get settings error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des paramètres',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update default settings
// @route   PUT /api/reminders/settings/defaults
// @access  Private (admin only)
exports.updateDefaultSettings = async (req, res) => {
  try {
    const { updateSettings } = require('../services/reminderService');
    updateSettings(req.body);

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'settings',
      metadata: { settings: req.body },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Paramètres mis à jour avec succès',
      data: req.body
    });

  } catch (error) {
    console.error('Update settings error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour des paramètres',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};