// controllers/dashboardController.js
const Client = require('../models/Client');
const Company = require('../models/Company');
const Document = require('../models/Document');
const Invoice = require('../models/Invoice');
const Reminder = require('../models/Reminder');
const ActivityLog = require('../models/ActivityLog');
const User = require('../models/User');
const { logActivity } = require('../utils/logger');
const mongoose = require('mongoose');

// @desc    Get main dashboard overview (Section 7)
// @route   GET /api/dashboard/overview
// @access  Private
exports.getOverview = async (req, res) => {
  try {
    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);
    
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfYear = new Date(now.getFullYear(), 0, 1);

    // Run all queries in parallel for better performance
    const [
      totalLeads,
      activeClients,
      totalCompanies,
      upcomingRenewals,
      pendingPayments,
      recentActivity,
      monthlyNewClients,
      monthlyRevenue,
      expiringDocuments,
      overdueReminders,
      userStats
    ] = await Promise.all([
      // Total leads (Section 7)
      Client.countDocuments({ 
        statut: { $in: ['Nouveau lead', 'Contacter', 'Intéressé'] } 
      }),

      // Active clients (Section 7)
      Client.countDocuments({ 
        statut: { $nin: ['Dossier clos', 'Renouvellement à venir'] } 
      }),

      // Companies active (Section 7)
      Company.countDocuments({ statut: 'Active' }),

      // Upcoming renewals in 30 days (Section 7)
      Company.countDocuments({
        $or: [
          { brExpiryDate: { $lte: thirtyDaysFromNow, $gte: now } },
          { annualReturnDueDate: { $lte: thirtyDaysFromNow, $gte: now } }
        ],
        statut: 'Active'
      }),

      // Payments pending (Section 7)
      Invoice.aggregate([
        {
          $match: {
            statutPaiement: { $in: ['En attente', 'Partiel'] }
          }
        },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            totalAmount: { $sum: '$montantRestant' }
          }
        }
      ]),

      // Recent activity log (Section 7)
      ActivityLog.find()
        .populate('userId', 'nom prenom email')
        .sort({ createdAt: -1 })
        .limit(10),

      // New clients this month
      Client.countDocuments({
        createdAt: { $gte: startOfMonth }
      }),

      // Revenue this month
      Invoice.aggregate([
        {
          $match: {
            datePaiement: { $gte: startOfMonth },
            statutPaiement: 'Payé'
          }
        },
        {
          $group: {
            _id: null,
            total: { $sum: '$montantFacture' }
          }
        }
      ]),

      // Expiring documents
      Document.countDocuments({
        expiryDate: { $lte: thirtyDaysFromNow, $gte: now }
      }),

      // Overdue reminders
      Reminder.countDocuments({
        dueDate: { $lt: now },
        status: { $in: ['pending', 'sent'] }
      }),

      // User statistics
      User.aggregate([
        {
          $group: {
            _id: '$role',
            count: { $sum: 1 }
          }
        }
      ])
    ]);

    // Get status distribution for chart
    const statusDistribution = await Client.aggregate([
      {
        $group: {
          _id: '$statut',
          count: { $sum: 1 }
        }
      },
      { $sort: { count: -1 } }
    ]);

    // Get recent companies
    const recentCompanies = await Company.find()
      .populate('clientId', 'nomContact prenomContact')
      .sort({ createdAt: -1 })
      .limit(5);

    // Get recent invoices
    const recentInvoices = await Invoice.find({
      statutPaiement: { $in: ['En attente', 'Partiel'] }
    })
      .populate('clientId', 'nomContact prenomContact')
      .sort({ dateFacture: -1 })
      .limit(5);

    // Log dashboard view
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'dashboard',
      metadata: { section: 'overview' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      data: {
        // Section 7 required metrics
        metrics: {
          totalLeads,
          activeClients,
          companiesActive: totalCompanies,
          upcomingRenewals: {
            count: upcomingRenewals,
            inNext30Days: upcomingRenewals
          },
          paymentsPending: {
            count: pendingPayments[0]?.count || 0,
            amount: pendingPayments[0]?.totalAmount || 0,
            currency: 'EUR' // You might want to handle multiple currencies
          }
        },
        // Additional useful metrics
        additionalMetrics: {
          newClientsThisMonth: monthlyNewClients,
          revenueThisMonth: monthlyRevenue[0]?.total || 0,
          expiringDocuments,
          overdueReminders
        },
        // Charts data
        charts: {
          statusDistribution: statusDistribution.map(item => ({
            status: item._id,
            count: item.count
          })),
          userDistribution: userStats.map(item => ({
            role: item._id,
            count: item.count
          }))
        },
        // Recent activity (Section 7)
        recentActivity: recentActivity.map(activity => ({
          id: activity._id,
          user: activity.userId ? `${activity.userId.prenom} ${activity.userId.nom}` : 'Système',
          action: activity.action,
          entityType: activity.entityType,
          details: activity.changes || activity.metadata,
          timestamp: activity.createdAt,
          ipAddress: activity.ipAddress
        })),
        // Recent items
        recentCompanies,
        recentInvoices,
        // Timestamp
        generatedAt: new Date()
      }
    });

  } catch (error) {
    console.error('Dashboard overview error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des données du tableau de bord',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get client statistics
// @route   GET /api/dashboard/clients/stats
// @access  Private
exports.getClientStats = async (req, res) => {
  try {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfYear = new Date(now.getFullYear(), 0, 1);

    const stats = await Client.aggregate([
      {
        $facet: {
          total: [
            { $count: 'count' }
          ],
          byStatus: [
            {
              $group: {
                _id: '$statut',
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
          bySource: [
            {
              $group: {
                _id: '$source',
                count: { $sum: 1 }
              }
            }
          ],
          byCountry: [
            {
              $group: {
                _id: '$pays',
                count: { $sum: 1 }
              }
            },
            { $sort: { count: -1 } },
            { $limit: 10 }
          ],
          newThisMonth: [
            {
              $match: {
                createdAt: { $gte: startOfMonth }
              }
            },
            { $count: 'count' }
          ],
          newThisYear: [
            {
              $match: {
                createdAt: { $gte: startOfYear }
              }
            },
            { $count: 'count' }
          ],
          withCompanies: [
            {
              $lookup: {
                from: 'companies',
                localField: '_id',
                foreignField: 'clientId',
                as: 'companies'
              }
            },
            {
              $match: {
                'companies.0': { $exists: true }
              }
            },
            { $count: 'count' }
          ],
          withPassport: [
            {
              $match: {
                'passeport.filename': { $exists: true }
              }
            },
            { $count: 'count' }
          ]
        }
      }
    ]);

    res.json({
      success: true,
      data: {
        total: stats[0].total[0]?.count || 0,
        byStatus: stats[0].byStatus,
        byType: stats[0].byType,
        bySource: stats[0].bySource,
        byCountry: stats[0].byCountry,
        newThisMonth: stats[0].newThisMonth[0]?.count || 0,
        newThisYear: stats[0].newThisYear[0]?.count || 0,
        withCompanies: stats[0].withCompanies[0]?.count || 0,
        withPassport: stats[0].withPassport[0]?.count || 0
      }
    });

  } catch (error) {
    console.error('Client stats error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques clients',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get client timeline (for charts)
// @route   GET /api/dashboard/clients/timeline
// @access  Private
exports.getClientTimeline = async (req, res) => {
  try {
    const { months: monthsParam = 12 } = req.query;  // ← Renamed to monthsParam
    
    const endDate = new Date();
    const startDate = new Date();
    startDate.setMonth(startDate.getMonth() - parseInt(monthsParam));

    const timeline = await Client.aggregate([
      {
        $match: {
          createdAt: { $gte: startDate, $lte: endDate }
        }
      },
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' }
          },
          count: { $sum: 1 }
        }
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]);

    // Format for chart - rename this array to avoid conflict
    const monthNames = [  // ← Renamed from 'months' to 'monthNames'
      'Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin',
      'Juil', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'
    ];

    const formattedTimeline = timeline.map(item => ({
      period: `${monthNames[item._id.month - 1]} ${item._id.year}`,  // ← Use monthNames
      count: item.count
    }));

    res.json({
      success: true,
      data: formattedTimeline
    });

  } catch (error) {
    console.error('Client timeline error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération de la timeline',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get clients by status (for Kanban overview)
// @route   GET /api/dashboard/clients/by-status
// @access  Private
exports.getClientsByStatus = async (req, res) => {
  try {
    const statuses = [
      'Nouveau lead',
      'Contacter',
      'Intéressé',
      'En attente documents',
      'Paiement reçu',
      'Société créée',
      'Dossier clos',
      'Renouvellement à venir'
    ];

    const stats = await Client.aggregate([
      {
        $group: {
          _id: '$statut',
          count: { $sum: 1 },
          totalValue: { $sum: { $ifNull: ['$montantEstime', 0] } }
        }
      }
    ]);

    // Ensure all statuses are represented
    const result = statuses.map(status => {
      const found = stats.find(s => s._id === status);
      return {
        status,
        count: found ? found.count : 0,
        totalValue: found ? found.totalValue : 0,
        color: getStatusColor(status)
      };
    });

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Clients by status error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statuts',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// Helper function for status colors
const getStatusColor = (status) => {
  const colors = {
    'Nouveau lead': '#3b82f6', // blue
    'Contacter': '#f59e0b',    // orange
    'Intéressé': '#10b981',    // green
    'En attente documents': '#ef4444', // red
    'Paiement reçu': '#8b5cf6', // purple
    'Société créée': '#06b6d4', // cyan
    'Dossier clos': '#6b7280',  // gray
    'Renouvellement à venir': '#f97316' // orange
  };
  return colors[status] || '#6b7280';
};

// @desc    Get clients by source
// @route   GET /api/dashboard/clients/by-source
// @access  Private
exports.getClientsBySource = async (req, res) => {
  try {
    const stats = await Client.aggregate([
      {
        $group: {
          _id: '$source',
          count: { $sum: 1 }
        }
      },
      { $sort: { count: -1 } }
    ]);

    const total = stats.reduce((sum, item) => sum + item.count, 0);

    const result = stats.map(item => ({
      source: item._id || 'Non spécifié',
      count: item.count,
      percentage: total > 0 ? Math.round((item.count / total) * 100) : 0
    }));

    res.json({
      success: true,
      data: result,
      total
    });

  } catch (error) {
    console.error('Clients by source error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des sources',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get clients by type
// @route   GET /api/dashboard/clients/by-type
// @access  Private
exports.getClientsByType = async (req, res) => {
  try {
    const stats = await Client.aggregate([
      {
        $group: {
          _id: '$type',
          count: { $sum: 1 }
        }
      }
    ]);

    const typeLabels = {
      'particulier': 'Particulier',
      'societe': 'Société',
      'ecommerce': 'E-commerce'
    };

    const result = stats.map(item => ({
      type: typeLabels[item._id] || item._id,
      count: item.count
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Clients by type error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des types',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get recent clients
// @route   GET /api/dashboard/clients/recent
// @access  Private
exports.getRecentClients = async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    const clients = await Client.find()
      .populate('responsableInterne', 'nom prenom')
      .sort({ createdAt: -1 })
      .limit(parseInt(limit))
      .lean();

    const result = clients.map(client => ({
      id: client._id,
      nom: client.nomContact,
      prenom: client.prenomContact,
      email: client.email,
      societe: client.nomSociete,
      statut: client.statut,
      responsable: client.responsableInterne ? 
        `${client.responsableInterne.prenom} ${client.responsableInterne.nom}` : 
        'Non assigné',
      createdAt: client.createdAt,
      statusColor: getStatusColor(client.statut)
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Recent clients error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des clients récents',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get company statistics
// @route   GET /api/dashboard/companies/stats
// @access  Private
exports.getCompanyStats = async (req, res) => {
  try {
    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

    const stats = await Company.aggregate([
      {
        $facet: {
          total: [
            { $count: 'count' }
          ],
          byStatus: [
            {
              $group: {
                _id: '$statut',
                count: { $sum: 1 }
              }
            }
          ],
          active: [
            {
              $match: { statut: 'Active' }
            },
            { $count: 'count' }
          ],
          brExpiringSoon: [
            {
              $match: {
                brExpiryDate: { $lte: thirtyDaysFromNow, $gte: now },
                statut: 'Active'
              }
            },
            { $count: 'count' }
          ],
          annualReturnDue: [
            {
              $match: {
                annualReturnDueDate: { $lte: thirtyDaysFromNow, $gte: now },
                statut: 'Active'
              }
            },
            { $count: 'count' }
          ]
        }
      }
    ]);

    res.json({
      success: true,
      data: {
        total: stats[0].total[0]?.count || 0,
        active: stats[0].active[0]?.count || 0,
        byStatus: stats[0].byStatus,
        brExpiringSoon: stats[0].brExpiringSoon[0]?.count || 0,
        annualReturnDue: stats[0].annualReturnDue[0]?.count || 0
      }
    });

  } catch (error) {
    console.error('Company stats error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques sociétés',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get expiring companies
// @route   GET /api/dashboard/companies/expiring
// @access  Private
exports.getExpiringCompanies = async (req, res) => {
  try {
    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

    const companies = await Company.find({
      $or: [
        { 
          brExpiryDate: { $lte: thirtyDaysFromNow, $gte: now },
          statut: 'Active'
        },
        { 
          annualReturnDueDate: { $lte: thirtyDaysFromNow, $gte: now },
          statut: 'Active'
        }
      ]
    })
      .populate('clientId', 'nomContact prenomContact email telephone')
      .sort({ brExpiryDate: 1, annualReturnDueDate: 1 })
      .limit(20);

    const result = companies.map(company => ({
      id: company._id,
      nomSociete: company.nomSociete,
      companyNumber: company.companyNumber,
      client: company.clientId ? 
        `${company.clientId.prenomContact} ${company.clientId.nomContact}` : 
        'N/A',
      clientEmail: company.clientId?.email,
      brExpiryDate: company.brExpiryDate,
      annualReturnDueDate: company.annualReturnDueDate,
      daysUntilBRExpiry: company.brExpiryDate ? 
        Math.ceil((company.brExpiryDate - now) / (1000 * 60 * 60 * 24)) : 
        null,
      daysUntilAnnualReturn: company.annualReturnDueDate ? 
        Math.ceil((company.annualReturnDueDate - now) / (1000 * 60 * 60 * 24)) : 
        null
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Expiring companies error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des sociétés expirantes',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get companies by status
// @route   GET /api/dashboard/companies/by-status
// @access  Private
exports.getCompaniesByStatus = async (req, res) => {
  try {
    const stats = await Company.aggregate([
      {
        $group: {
          _id: '$statut',
          count: { $sum: 1 }
        }
      }
    ]);

    const statusColors = {
      'Active': '#10b981',  // green
      'Pending': '#f59e0b', // orange
      'Closed': '#6b7280'   // gray
    };

    const result = stats.map(item => ({
      status: item._id,
      count: item.count,
      color: statusColors[item._id] || '#6b7280'
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Companies by status error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statuts sociétés',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get recent companies
// @route   GET /api/dashboard/companies/recent
// @access  Private
exports.getRecentCompanies = async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    const companies = await Company.find()
      .populate('clientId', 'nomContact prenomContact email')
      .sort({ createdAt: -1 })
      .limit(parseInt(limit))
      .lean();

    const result = companies.map(company => ({
      id: company._id,
      nomSociete: company.nomSociete,
      companyNumber: company.companyNumber,
      client: company.clientId ? 
        `${company.clientId.prenomContact} ${company.clientId.nomContact}` : 
        'N/A',
      statut: company.statut,
      dateIncorporation: company.dateIncorporation,
      brExpiryDate: company.brExpiryDate
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Recent companies error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des sociétés récentes',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get document statistics
// @route   GET /api/dashboard/documents/stats
// @access  Private
exports.getDocumentStats = async (req, res) => {
  try {
    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

    const stats = await Document.aggregate([
      {
        $facet: {
          total: [
            { $count: 'count' }
          ],
          byType: [
            {
              $group: {
                _id: '$documentType',
                count: { $sum: 1 },
                totalSize: { $sum: '$fileSize' }
              }
            }
          ],
          expiringSoon: [
            {
              $match: {
                expiryDate: { $lte: thirtyDaysFromNow, $gte: now }
              }
            },
            { $count: 'count' }
          ],
          expired: [
            {
              $match: {
                expiryDate: { $lt: now }
              }
            },
            { $count: 'count' }
          ],
          totalSize: [
            {
              $group: {
                _id: null,
                total: { $sum: '$fileSize' }
              }
            }
          ]
        }
      }
    ]);

    // Format document types with labels
    const typeLabels = {
      'passeport': 'Passeports',
      'nnc1': 'NNC1',
      'certificate_incorporation': 'Certificats d\'Incorporation',
      'br_certificate': 'Certificats BR',
      'annual_return': 'Rapports Annuels',
      'justificatif_domicile': 'Justificatifs de Domicile',
      'certificat_enregistrement': 'Certificats d\'Enregistrement',
      'kyc': 'KYC',
      'other': 'Autres'
    };

    const byType = stats[0].byType.map(item => ({
      type: typeLabels[item._id] || item._id,
      count: item.count,
      totalSize: item.totalSize,
      percentage: stats[0].total[0]?.count ? 
        Math.round((item.count / stats[0].total[0].count) * 100) : 0
    }));

    res.json({
      success: true,
      data: {
        total: stats[0].total[0]?.count || 0,
        totalSize: stats[0].totalSize[0]?.total || 0,
        byType,
        expiringSoon: stats[0].expiringSoon[0]?.count || 0,
        expired: stats[0].expired[0]?.count || 0
      }
    });

  } catch (error) {
    console.error('Document stats error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques documents',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get recent documents
// @route   GET /api/dashboard/documents/recent
// @access  Private
exports.getRecentDocuments = async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    const documents = await Document.find()
      .populate('clientId', 'nomContact prenomContact')
      .populate('companyId', 'nomSociete')
      .populate('uploadedBy', 'nom prenom')
      .sort({ createdAt: -1 })
      .limit(parseInt(limit))
      .lean();

    const result = documents.map(doc => ({
      id: doc._id,
      type: doc.documentType,
      filename: doc.originalFilename,
      client: doc.clientId ? 
        `${doc.clientId.prenomContact} ${doc.clientId.nomContact}` : 
        'N/A',
      company: doc.companyId?.nomSociete,
      uploadedBy: doc.uploadedBy ? 
        `${doc.uploadedBy.prenom} ${doc.uploadedBy.nom}` : 
        'Système',
      uploadedAt: doc.createdAt,
      fileSize: doc.fileSize,
      expiryDate: doc.expiryDate
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Recent documents error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des documents récents',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get expiring documents
// @route   GET /api/dashboard/documents/expiring
// @access  Private
exports.getExpiringDocuments = async (req, res) => {
  try {
    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

    const documents = await Document.find({
      expiryDate: { $lte: thirtyDaysFromNow, $gte: now }
    })
      .populate('clientId', 'nomContact prenomContact email')
      .populate('companyId', 'nomSociete')
      .sort({ expiryDate: 1 })
      .limit(20);

    const result = documents.map(doc => ({
      id: doc._id,
      type: doc.documentType,
      filename: doc.originalFilename,
      client: doc.clientId ? 
        `${doc.clientId.prenomContact} ${doc.clientId.nomContact}` : 
        'N/A',
      clientEmail: doc.clientId?.email,
      company: doc.companyId?.nomSociete,
      expiryDate: doc.expiryDate,
      daysUntilExpiry: Math.ceil((doc.expiryDate - now) / (1000 * 60 * 60 * 24))
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Expiring documents error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des documents expirants',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get invoice statistics
// @route   GET /api/dashboard/invoices/stats
// @access  Private
exports.getInvoiceStats = async (req, res) => {
  try {
    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

    const stats = await Invoice.aggregate([
      {
        $facet: {
          total: [
            {
              $group: {
                _id: null,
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
                }
              }
            }
          ],
          byStatus: [
            {
              $group: {
                _id: '$statutPaiement',
                count: { $sum: 1 },
                amount: { $sum: '$montantFacture' }
              }
            }
          ],
          byCurrency: [
            {
              $group: {
                _id: '$devise',
                count: { $sum: 1 },
                amount: { $sum: '$montantFacture' }
              }
            }
          ],
          pending: [
            {
              $match: {
                statutPaiement: { $in: ['En attente', 'Partiel'] }
              }
            },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                amount: { $sum: '$montantRestant' }
              }
            }
          ],
          upcoming: [
            {
              $match: {
                prochaineEcheance: { $lte: thirtyDaysFromNow, $gte: now },
                statutPaiement: { $in: ['En attente', 'Partiel'] }
              }
            },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                amount: { $sum: '$montantRestant' }
              }
            }
          ],
          overdue: [
            {
              $match: {
                prochaineEcheance: { $lt: now },
                statutPaiement: { $in: ['En attente', 'Partiel'] }
              }
            },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                amount: { $sum: '$montantRestant' }
              }
            }
          ]
        }
      }
    ]);

    res.json({
      success: true,
      data: {
        total: stats[0].total[0] || { count: 0, totalAmount: 0, paidAmount: 0 },
        byStatus: stats[0].byStatus,
        byCurrency: stats[0].byCurrency,
        pending: stats[0].pending[0] || { count: 0, amount: 0 },
        upcoming: stats[0].upcoming[0] || { count: 0, amount: 0 },
        overdue: stats[0].overdue[0] || { count: 0, amount: 0 }
      }
    });

  } catch (error) {
    console.error('Invoice stats error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques factures',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get pending invoices (Section 7)
// @route   GET /api/dashboard/invoices/pending
// @access  Private
exports.getPendingInvoices = async (req, res) => {
  try {
    const invoices = await Invoice.find({
      statutPaiement: { $in: ['En attente', 'Partiel'] }
    })
      .populate('clientId', 'nomContact prenomContact email telephone')
      .populate('companyId', 'nomSociete')
      .sort({ dateFacture: 1 })
      .limit(20);

    const result = invoices.map(invoice => ({
      id: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      client: invoice.clientId ? 
        `${invoice.clientId.prenomContact} ${invoice.clientId.nomContact}` : 
        'N/A',
      clientEmail: invoice.clientId?.email,
      company: invoice.companyId?.nomSociete,
      montant: invoice.montantFacture,
      montantRestant: invoice.montantRestant,
      devise: invoice.devise,
      statut: invoice.statutPaiement,
      dateFacture: invoice.dateFacture,
      dateEcheance: invoice.prochaineEcheance,
      joursDeRetard: invoice.prochaineEcheance && invoice.prochaineEcheance < new Date() ?
        Math.ceil((new Date() - invoice.prochaineEcheance) / (1000 * 60 * 60 * 24)) :
        0
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Pending invoices error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des factures en attente',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get recent invoices
// @route   GET /api/dashboard/invoices/recent
// @access  Private
exports.getRecentInvoices = async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    const invoices = await Invoice.find()
      .populate('clientId', 'nomContact prenomContact')
      .populate('companyId', 'nomSociete')
      .sort({ createdAt: -1 })
      .limit(parseInt(limit))
      .lean();

    const result = invoices.map(invoice => ({
      id: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      client: invoice.clientId ? 
        `${invoice.clientId.prenomContact} ${invoice.clientId.nomContact}` : 
        'N/A',
      company: invoice.companyId?.nomSociete,
      montant: invoice.montantFacture,
      devise: invoice.devise,
      statut: invoice.statutPaiement,
      dateFacture: invoice.dateFacture
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Recent invoices error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des factures récentes',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get monthly invoice statistics
// @route   GET /api/dashboard/invoices/monthly
// @access  Private
exports.getMonthlyInvoiceStats = async (req, res) => {
  try {
    const { year = new Date().getFullYear() } = req.query;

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
          }
        }
      },
      { $sort: { _id: 1 } }
    ]);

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
        paidAmount: stats?.paidAmount || 0
      };
    });

    res.json({
      success: true,
      year,
      data: result
    });

  } catch (error) {
    console.error('Monthly invoice stats error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques mensuelles',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get reminder statistics (Section 7 - Upcoming renewals)
// @route   GET /api/dashboard/reminders/stats
// @access  Private
exports.getReminderStats = async (req, res) => {
  try {
    const now = new Date();
    const sevenDaysFromNow = new Date();
    sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);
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
          upcoming: [
            {
              $match: {
                dueDate: { $gte: now, $lte: thirtyDaysFromNow },
                status: { $in: ['pending', 'sent'] }
              }
            },
            { $count: 'count' }
          ],
          urgent: [
            {
              $match: {
                dueDate: { $gte: now, $lte: sevenDaysFromNow },
                status: { $in: ['pending', 'sent'] }
              }
            },
            { $count: 'count' }
          ],
          overdue: [
            {
              $match: {
                dueDate: { $lt: now },
                status: { $in: ['pending', 'sent'] }
              }
            },
            { $count: 'count' }
          ]
        }
      }
    ]);

    res.json({
      success: true,
      data: {
        byStatus: stats[0].byStatus,
        byType: stats[0].byType,
        upcoming: stats[0].upcoming[0]?.count || 0,
        urgent: stats[0].urgent[0]?.count || 0,
        overdue: stats[0].overdue[0]?.count || 0
      }
    });

  } catch (error) {
    console.error('Reminder stats error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des statistiques rappels',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get upcoming reminders (Section 7)
// @route   GET /api/dashboard/reminders/upcoming
// @access  Private
exports.getUpcomingReminders = async (req, res) => {
  try {
    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

    const reminders = await Reminder.find({
      dueDate: { $gte: now, $lte: thirtyDaysFromNow },
      status: { $in: ['pending', 'sent'] }
    })
      .populate('clientId', 'nomContact prenomContact email telephone')
      .populate('companyId', 'nomSociete')
      .populate('invoiceId', 'invoiceNumber montantFacture')
      .sort({ dueDate: 1 })
      .limit(20);

    const result = reminders.map(reminder => ({
      id: reminder._id,
      type: reminder.type,
      title: reminder.title,
      description: reminder.description,
      client: reminder.clientId ? 
        `${reminder.clientId.prenomContact} ${reminder.clientId.nomContact}` : 
        'N/A',
      clientEmail: reminder.clientId?.email,
      company: reminder.companyId?.nomSociete,
      dueDate: reminder.dueDate,
      daysUntilDue: reminder.daysUntilDue,
      priority: reminder.priority,
      statusColor: reminder.statusColor,
      statusLabel: reminder.statusLabel
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Upcoming reminders error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des rappels à venir',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get overdue reminders
// @route   GET /api/dashboard/reminders/overdue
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
      .sort({ dueDate: 1 })
      .limit(20);

    const result = reminders.map(reminder => ({
      id: reminder._id,
      type: reminder.type,
      title: reminder.title,
      client: reminder.clientId ? 
        `${reminder.clientId.prenomContact} ${reminder.clientId.nomContact}` : 
        'N/A',
      clientEmail: reminder.clientId?.email,
      company: reminder.companyId?.nomSociete,
      dueDate: reminder.dueDate,
      daysOverdue: reminder.daysUntilDue * -1, // Convert to positive number
      priority: reminder.priority,
      statusColor: reminder.statusColor,
      statusLabel: reminder.statusLabel
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Overdue reminders error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des rappels en retard',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get recent activity (Section 7)
// @route   GET /api/dashboard/activity/recent
// @access  Private
exports.getRecentActivity = async (req, res) => {
  try {
    const { limit = 20 } = req.query;

    const activities = await ActivityLog.find()
      .populate('userId', 'nom prenom email')
      .sort({ createdAt: -1 })
      .limit(parseInt(limit));

    const result = activities.map(activity => ({
      id: activity._id,
      user: activity.userId ? 
        `${activity.userId.prenom} ${activity.userId.nom}` : 
        'Système',
      userEmail: activity.userId?.email,
      action: activity.action,
      entityType: activity.entityType,
      description: getActivityDescription(activity),
      timestamp: activity.createdAt,
      ipAddress: activity.ipAddress,
      status: activity.status
    }));

    res.json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Recent activity error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des activités récentes',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// Helper function to generate human-readable activity descriptions
const getActivityDescription = (activity) => {
  const actionMap = {
    'CREATE': 'a créé',
    'UPDATE': 'a modifié',
    'DELETE': 'a supprimé',
    'VIEW': 'a consulté',
    'LOGIN': 's\'est connecté',
    'LOGOUT': 's\'est déconnecté',
    '2FA_VERIFY': 'a vérifié 2FA',
    'DOWNLOAD': 'a téléchargé',
    'UPLOAD': 'a téléchargé',
    'STATUS_CHANGE': 'a changé le statut de',
    'EXPORT': 'a exporté'
  };

  const entityMap = {
    'client': 'client',
    'company': 'société',
    'invoice': 'facture',
    'document': 'document',
    'user': 'utilisateur',
    'reminder': 'rappel'
  };

  const action = actionMap[activity.action] || activity.action;
  const entity = entityMap[activity.entityType] || activity.entityType;

  let description = `${action} ${entity}`;

  if (activity.changes) {
    if (activity.changes.field) {
      description += ` (${activity.changes.field})`;
    }
    if (activity.changes.from && activity.changes.to) {
      description += `: de "${activity.changes.from}" à "${activity.changes.to}"`;
    }
  }

  return description;
};

// @desc    Get performance metrics
// @route   GET /api/dashboard/performance
// @access  Private
exports.getPerformanceMetrics = async (req, res) => {
  try {
    const now = new Date();
    const startOfDay = new Date(now.setHours(0, 0, 0, 0));
    const startOfWeek = new Date(now.setDate(now.getDate() - now.getDay()));
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const metrics = {
      responseTime: await calculateAverageResponseTime(),
      activeUsers: await User.countDocuments({ 
        lastLogin: { $gte: startOfDay } 
      }),
      apiCalls: await ActivityLog.countDocuments({
        createdAt: { $gte: startOfDay }
      }),
      storageUsed: await calculateStorageUsed(),
      databaseSize: await getDatabaseSize(),
      systemUptime: process.uptime()
    };

    res.json({
      success: true,
      data: metrics
    });

  } catch (error) {
    console.error('Performance metrics error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des métriques de performance',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// Helper function to calculate average response time
const calculateAverageResponseTime = async () => {
  // This would typically come from your monitoring system
  // For now, return a placeholder
  return 250; // milliseconds
};

// Helper function to calculate storage used
const calculateStorageUsed = async () => {
  const result = await Document.aggregate([
    {
      $group: {
        _id: null,
        total: { $sum: '$fileSize' }
      }
    }
  ]);
  return result[0]?.total || 0;
};

// Helper function to get database size
const getDatabaseSize = async () => {
  try {
    const stats = await mongoose.connection.db.stats();
    return stats.dataSize;
  } catch (error) {
    console.error('Error getting database size:', error);
    return 0;
  }
};

// @desc    Export dashboard summary
// @route   GET /api/dashboard/export/summary
// @access  Private
exports.exportDashboardSummary = async (req, res) => {
  try {
    // Get all dashboard data
    const overview = await exports.getOverview(req, res);
    const clientStats = await exports.getClientStats(req, res);
    const companyStats = await exports.getCompanyStats(req, res);
    const invoiceStats = await exports.getInvoiceStats(req, res);
    const reminderStats = await exports.getReminderStats(req, res);

    const summary = {
      generatedAt: new Date(),
      generatedBy: req.user.email,
      overview: overview.data,
      clients: clientStats.data,
      companies: companyStats.data,
      invoices: invoiceStats.data,
      reminders: reminderStats.data
    };

    // Log export
    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'EXPORT',
      entityType: 'dashboard',
      metadata: { format: 'json' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      data: summary
    });

  } catch (error) {
    console.error('Export dashboard error:', error);
    res.status(500).json({
      message: 'Erreur lors de l\'export du tableau de bord',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};