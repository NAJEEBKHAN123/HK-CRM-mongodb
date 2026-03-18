// controllers/userController.js
const User = require('../models/User');
const ActivityLog = require('../models/ActivityLog');
const Client = require('../models/Client');
const Company = require('../models/Company');
const Invoice = require('../models/Invoice');
const Document = require('../models/Document');
const Reminder = require('../models/Reminder');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const { logActivity } = require('../utils/logger');
const { sendEmail } = require('../utils/email');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

// @desc    Get current user profile
// @route   GET /api/users/profile
// @access  Private
exports.getProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user.id)
      .select('-password -twoFactorSecret -resetPasswordToken -resetPasswordExpire')
      .lean();

    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    // Get user activity stats
    const activityStats = await ActivityLog.aggregate([
      {
        $match: { userId: user._id }
      },
      {
        $group: {
          _id: null,
          totalActions: { $sum: 1 },
          lastLogin: { $max: '$createdAt' },
          uniqueActions: { $addToSet: '$action' }
        }
      }
    ]);

    // Get user's clients count
    const clientsCount = await Client.countDocuments({ 
      $or: [
        { createdBy: user._id },
        { responsableInterne: user._id }
      ]
    });

    res.json({
      success: true,
      data: {
        ...user,
        stats: {
          totalActions: activityStats[0]?.totalActions || 0,
          lastLogin: user.lastLogin,
          clientsManaged: clientsCount,
          uniqueActions: activityStats[0]?.uniqueActions?.length || 0
        }
      }
    });

  } catch (error) {
    console.error('Get profile error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération du profil',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update current user profile
// @route   PUT /api/users/profile
// @access  Private
exports.updateProfile = async (req, res) => {
  try {
    const { nom, prenom, email } = req.body;

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    // Check if email is already taken
    if (email && email !== user.email) {
      const existingUser = await User.findOne({ email });
      if (existingUser) {
        return res.status(400).json({ message: 'Cet email est déjà utilisé' });
      }
      user.email = email;
    }

    if (nom) user.nom = nom;
    if (prenom) user.prenom = prenom;

    await user.save();

    await logActivity({
      userId: user._id,
      userEmail: user.email,
      action: 'UPDATE',
      entityType: 'user',
      entityId: user._id,
      changes: { fields: Object.keys(req.body) },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Profil mis à jour avec succès',
      data: {
        id: user._id,
        email: user.email,
        nom: user.nom,
        prenom: user.prenom,
        role: user.role
      }
    });

  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du profil',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Change password
// @route   POST /api/users/profile/change-password
// @access  Private
exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    // Verify current password
    const validPassword = await user.comparePassword(currentPassword);
    if (!validPassword) {
      return res.status(401).json({ message: 'Mot de passe actuel incorrect' });
    }

    // Update password
    user.password = newPassword;
    await user.save();

    await logActivity({
      userId: user._id,
      userEmail: user.email,
      action: 'UPDATE',
      entityType: 'user',
      entityId: user._id,
      changes: { field: 'password' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    // Send confirmation email
    await sendEmail(
      user.email,
      '🔐 Mot de passe modifié',
      `
        <h2>Bonjour ${user.prenom} ${user.nom},</h2>
        <p>Votre mot de passe a été modifié avec succès.</p>
        <p>Si vous n'êtes pas à l'origine de cette modification, contactez immédiatement un administrateur.</p>
        <p>Cordialement,<br>Votre équipe HK Client Manager</p>
      `
    );

    res.json({
      success: true,
      message: 'Mot de passe modifié avec succès'
    });

  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({
      message: 'Erreur lors du changement de mot de passe',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Disable 2FA (with admin approval)
// @route   POST /api/users/profile/2fa/disable
// @access  Private
exports.disable2FA = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    // Generate new secret
    const secret = speakeasy.generateSecret({
      name: `HK Client Manager (${user.email})`,
      issuer: 'HK Client Manager'
    });

    user.twoFactorSecret = secret.base32;
    user.twoFactorVerified = false;
    await user.save();

    // Generate QR code
    const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url);

    await logActivity({
      userId: user._id,
      userEmail: user.email,
      action: 'UPDATE',
      entityType: 'user',
      entityId: user._id,
      changes: { field: '2fa', action: 'reset' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: '2FA réinitialisé. Scannez le nouveau QR code.',
      qrCode: qrCodeUrl,
      secret: secret.base32
    });

  } catch (error) {
    console.error('Disable 2FA error:', error);
    res.status(500).json({
      message: 'Erreur lors de la réinitialisation 2FA',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get user's activity
// @route   GET /api/users/profile/activity
// @access  Private
exports.getMyActivity = async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    const activities = await ActivityLog.find({ userId: req.user.id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    const total = await ActivityLog.countDocuments({ userId: req.user.id });

    res.json({
      success: true,
      data: activities,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });

  } catch (error) {
    console.error('Get my activity error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération de l\'activité',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// ADMIN ROUTES

// @desc    Get all users
// @route   GET /api/users
// @access  Private (admin only)
exports.getUsers = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search,
      role,
      isActive,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    const filter = {};

    if (search) {
      filter.$or = [
        { nom: { $regex: search, $options: 'i' } },
        { prenom: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } }
      ];
    }

    if (role) filter.role = role;
    if (isActive !== undefined) filter.isActive = isActive === 'true';

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    const sort = {};
    sort[sortBy] = sortOrder === 'desc' ? -1 : 1;

    const users = await User.find(filter)
      .select('-password -twoFactorSecret -resetPasswordToken -resetPasswordExpire')
      .sort(sort)
      .skip(skip)
      .limit(limitNum)
      .lean();

    const total = await User.countDocuments(filter);

    // Get additional stats for each user
    const usersWithStats = await Promise.all(users.map(async (user) => {
      const [
        clientsCreated,
        clientsManaged,
        companiesCreated,
        activitiesCount,
        lastActivity
      ] = await Promise.all([
        Client.countDocuments({ createdBy: user._id }),
        Client.countDocuments({ responsableInterne: user._id }),
        Company.countDocuments({ createdBy: user._id }),
        ActivityLog.countDocuments({ userId: user._id }),
        ActivityLog.findOne({ userId: user._id }).sort({ createdAt: -1 })
      ]);

      return {
        ...user,
        stats: {
          clientsCreated,
          clientsManaged,
          companiesCreated,
          activitiesCount,
          lastActivity: lastActivity?.createdAt,
          lastLogin: user.lastLogin
        }
      };
    }));

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'VIEW',
      entityType: 'user',
      metadata: { filter, page: pageNum },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      data: usersWithStats,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });

  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des utilisateurs',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get single user by ID
// @route   GET /api/users/:id
// @access  Private (admin only)
exports.getUserById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID utilisateur invalide' });
    }

    const user = await User.findById(id)
      .select('-password -twoFactorSecret -resetPasswordToken -resetPasswordExpire')
      .lean();

    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    // Get detailed stats
    const [
      clientsCreated,
      clientsManaged,
      companiesCreated,
      invoicesCreated,
      documentsUploaded,
      activities,
      recentActivity
    ] = await Promise.all([
      Client.countDocuments({ createdBy: id }),
      Client.countDocuments({ responsableInterne: id }),
      Company.countDocuments({ createdBy: id }),
      Invoice.countDocuments({ createdBy: id }),
      Document.countDocuments({ uploadedBy: id }),
      ActivityLog.find({ userId: id }).sort({ createdAt: -1 }).limit(100),
      ActivityLog.find({ userId: id }).sort({ createdAt: -1 }).limit(10)
    ]);

    // Get activity by day for the last 30 days
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const activityTimeline = await ActivityLog.aggregate([
      {
        $match: {
          userId: mongoose.Types.ObjectId(id),
          createdAt: { $gte: thirtyDaysAgo }
        }
      },
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' },
            day: { $dayOfMonth: '$createdAt' }
          },
          count: { $sum: 1 }
        }
      },
      { $sort: { '_id.year': 1, '_id.month': 1, '_id.day': 1 } }
    ]);

    res.json({
      success: true,
      data: {
        ...user,
        stats: {
          clientsCreated,
          clientsManaged,
          companiesCreated,
          invoicesCreated,
          documentsUploaded,
          totalActivities: activities.length
        },
        activityTimeline,
        recentActivity
      }
    });

  } catch (error) {
    console.error('Get user by ID error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération de l\'utilisateur',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Create new user
// @route   POST /api/users
// @access  Private (admin only)
exports.createUser = async (req, res) => {
  try {
    const { email, password, nom, prenom, role } = req.body;

    // Check if user exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: 'Un utilisateur avec cet email existe déjà' });
    }

    // Generate 2FA secret
    const secret = speakeasy.generateSecret({
      name: `HK Client Manager (${email})`,
      issuer: 'HK Client Manager'
    });

    // Create user
    const user = new User({
      email,
      password,
      nom,
      prenom,
      role: role || 'assistant',
      twoFactorSecret: secret.base32,
      twoFactorEnabled: true,
      twoFactorVerified: false,
      createdBy: req.user.id
    });

    await user.save();

    // Generate QR code
    const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url);

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'CREATE',
      entityType: 'user',
      entityId: user._id,
      changes: { after: { email, nom, prenom, role } },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    // Send welcome email
    await sendEmail(
      email,
      'Bienvenue sur HK Client Manager',
      `
        <h2>Bonjour ${prenom} ${nom},</h2>
        <p>Votre compte a été créé sur la plateforme HK Client Manager.</p>
        <p><strong>Email:</strong> ${email}</p>
        <p><strong>Mot de passe temporaire:</strong> ${password}</p>
        <p>Vous devrez scanner le QR code ci-dessous avec Google Authenticator pour configurer la 2FA.</p>
        <p><img src="${qrCodeUrl}" alt="QR Code 2FA"></p>
        <p>Connectez-vous à l'adresse suivante: ${process.env.CLIENT_URL}</p>
        <p>Cordialement,<br>L'équipe HK Client Manager</p>
      `
    );

    res.status(201).json({
      success: true,
      message: 'Utilisateur créé avec succès',
      data: {
        id: user._id,
        email: user.email,
        nom: user.nom,
        prenom: user.prenom,
        role: user.role,
        qrCode: qrCodeUrl,
        secret: secret.base32
      }
    });

  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({
      message: 'Erreur lors de la création de l\'utilisateur',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update user
// @route   PUT /api/users/:id
// @access  Private (admin only)
exports.updateUser = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID utilisateur invalide' });
    }

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    // Don't allow modifying own admin privileges
    if (id === req.user.id && req.body.role && req.body.role !== user.role) {
      return res.status(400).json({ 
        message: 'Vous ne pouvez pas modifier votre propre rôle' 
      });
    }

    const oldData = user.toObject();

    // Update fields
    if (req.body.email && req.body.email !== user.email) {
      const existingUser = await User.findOne({ email: req.body.email });
      if (existingUser) {
        return res.status(400).json({ message: 'Cet email est déjà utilisé' });
      }
      user.email = req.body.email;
    }

    if (req.body.nom) user.nom = req.body.nom;
    if (req.body.prenom) user.prenom = req.body.prenom;
    if (req.body.role) user.role = req.body.role;
    if (req.body.isActive !== undefined) user.isActive = req.body.isActive;

    user.updatedBy = req.user.id;
    await user.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'user',
      entityId: user._id,
      changes: {
        before: oldData,
        after: user.toObject(),
        fields: Object.keys(req.body)
      },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Utilisateur mis à jour avec succès',
      data: {
        id: user._id,
        email: user.email,
        nom: user.nom,
        prenom: user.prenom,
        role: user.role,
        isActive: user.isActive
      }
    });

  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour de l\'utilisateur',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Delete user
// @route   DELETE /api/users/:id
// @access  Private (admin only)
exports.deleteUser = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID utilisateur invalide' });
    }

    // Don't allow deleting yourself
    if (id === req.user.id) {
      return res.status(400).json({ message: 'Vous ne pouvez pas supprimer votre propre compte' });
    }

    // Check if user has related data
    const [
      clientsCreated,
      clientsManaged,
      companiesCreated,
      invoicesCreated,
      documentsUploaded
    ] = await Promise.all([
      Client.countDocuments({ createdBy: id }),
      Client.countDocuments({ responsableInterne: id }),
      Company.countDocuments({ createdBy: id }),
      Invoice.countDocuments({ createdBy: id }),
      Document.countDocuments({ uploadedBy: id })
    ]);

    if (clientsCreated > 0 || clientsManaged > 0 || companiesCreated > 0 || 
        invoicesCreated > 0 || documentsUploaded > 0) {
      return res.status(400).json({
        message: 'Impossible de supprimer cet utilisateur car il a des données associées',
        details: {
          clientsCreated,
          clientsManaged,
          companiesCreated,
          invoicesCreated,
          documentsUploaded
        }
      });
    }

    const user = await User.findByIdAndDelete(id);

    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'DELETE',
      entityType: 'user',
      entityId: id,
      changes: { deleted: user.email },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Utilisateur supprimé avec succès'
    });

  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({
      message: 'Erreur lors de la suppression de l\'utilisateur',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Update user role
// @route   PATCH /api/users/:id/role
// @access  Private (admin only)
exports.updateUserRole = async (req, res) => {
  try {
    const { id } = req.params;
    const { role } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID utilisateur invalide' });
    }

    // Don't allow modifying own role
    if (id === req.user.id) {
      return res.status(400).json({ message: 'Vous ne pouvez pas modifier votre propre rôle' });
    }

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    const oldRole = user.role;
    user.role = role;
    user.updatedBy = req.user.id;
    await user.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'user',
      entityId: user._id,
      changes: { field: 'role', from: oldRole, to: role },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Rôle mis à jour avec succès',
      data: { id: user._id, role: user.role }
    });

  } catch (error) {
    console.error('Update user role error:', error);
    res.status(500).json({
      message: 'Erreur lors de la mise à jour du rôle',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Toggle user active status
// @route   PATCH /api/users/:id/status
// @access  Private (admin only)
exports.toggleUserStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { isActive } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID utilisateur invalide' });
    }

    // Don't allow deactivating yourself
    if (id === req.user.id && !isActive) {
      return res.status(400).json({ message: 'Vous ne pouvez pas désactiver votre propre compte' });
    }

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    const oldStatus = user.isActive;
    user.isActive = isActive;
    user.updatedBy = req.user.id;
    await user.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'user',
      entityId: user._id,
      changes: { field: 'isActive', from: oldStatus, to: isActive },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    // Send email notification
    await sendEmail(
      user.email,
      `Compte ${isActive ? 'activé' : 'désactivé'}`,
      `
        <h2>Bonjour ${user.prenom} ${user.nom},</h2>
        <p>Votre compte a été ${isActive ? 'activé' : 'désactivé'} par un administrateur.</p>
        ${!isActive ? '<p>Vous ne pourrez plus vous connecter jusqu\'à ce qu\'un administrateur réactive votre compte.</p>' : ''}
        <p>Cordialement,<br>L\'équipe HK Client Manager</p>
      `
    );

    res.json({
      success: true,
      message: `Compte ${isActive ? 'activé' : 'désactivé'} avec succès`,
      data: { id: user._id, isActive: user.isActive }
    });

  } catch (error) {
    console.error('Toggle user status error:', error);
    res.status(500).json({
      message: 'Erreur lors du changement de statut',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Reset user 2FA
// @route   POST /api/users/:id/reset-2fa
// @access  Private (admin only)
exports.resetUser2FA = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID utilisateur invalide' });
    }

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    // Generate new secret
    const secret = speakeasy.generateSecret({
      name: `HK Client Manager (${user.email})`,
      issuer: 'HK Client Manager'
    });

    user.twoFactorSecret = secret.base32;
    user.twoFactorVerified = false;
    user.updatedBy = req.user.id;
    await user.save();

    // Generate QR code
    const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url);

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'user',
      entityId: user._id,
      changes: { field: '2fa', action: 'reset_by_admin' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    // Send email to user
    await sendEmail(
      user.email,
      'Réinitialisation 2FA',
      `
        <h2>Bonjour ${user.prenom} ${user.nom},</h2>
        <p>Votre configuration 2FA a été réinitialisée par un administrateur.</p>
        <p>Scannez le QR code ci-dessous avec Google Authenticator pour configurer votre nouvelle 2FA.</p>
        <p><img src="${qrCodeUrl}" alt="QR Code 2FA"></p>
        <p>Si vous n'êtes pas à l'origine de cette modification, contactez immédiatement votre administrateur.</p>
        <p>Cordialement,<br>L'équipe HK Client Manager</p>
      `
    );

    res.json({
      success: true,
      message: '2FA réinitialisé avec succès',
      qrCode: qrCodeUrl,
      secret: secret.base32
    });

  } catch (error) {
    console.error('Reset user 2FA error:', error);
    res.status(500).json({
      message: 'Erreur lors de la réinitialisation 2FA',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Reset user password
// @route   POST /api/users/:id/reset-password
// @access  Private (admin only)
exports.resetUserPassword = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID utilisateur invalide' });
    }

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    // Generate temporary password
    const tempPassword = Math.random().toString(36).slice(-8) + 
                        Math.random().toString(36).slice(-8).toUpperCase();

    user.password = tempPassword;
    user.updatedBy = req.user.id;
    await user.save();

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'UPDATE',
      entityType: 'user',
      entityId: user._id,
      changes: { field: 'password', action: 'reset_by_admin' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    // Send email with temporary password
    await sendEmail(
      user.email,
      'Réinitialisation de mot de passe',
      `
        <h2>Bonjour ${user.prenom} ${user.nom},</h2>
        <p>Votre mot de passe a été réinitialisé par un administrateur.</p>
        <p><strong>Nouveau mot de passe temporaire:</strong> ${tempPassword}</p>
        <p>Vous devrez changer ce mot de passe lors de votre prochaine connexion.</p>
        <p>Connectez-vous à l'adresse suivante: ${process.env.CLIENT_URL}</p>
        <p>Cordialement,<br>L'équipe HK Client Manager</p>
      `
    );

    res.json({
      success: true,
      message: 'Mot de passe réinitialisé avec succès',
      temporaryPassword: tempPassword
    });

  } catch (error) {
    console.error('Reset user password error:', error);
    res.status(500).json({
      message: 'Erreur lors de la réinitialisation du mot de passe',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// MANAGER ROUTES

// @desc    Get team overview
// @route   GET /api/users/team/overview
// @access  Private (manager, admin)
exports.getTeamOverview = async (req, res) => {
  try {
    const teamMembers = await User.find({ isActive: true })
      .select('nom prenom email role lastLogin createdAt')
      .lean();

    const teamStats = await Promise.all(teamMembers.map(async (member) => {
      const [
        clientsManaged,
        activeTasks,
        recentActivity
      ] = await Promise.all([
        Client.countDocuments({ responsableInterne: member._id }),
        Reminder.countDocuments({ 
          createdBy: member._id, 
          status: 'pending' 
        }),
        ActivityLog.findOne({ userId: member._id })
          .sort({ createdAt: -1 })
          .select('createdAt')
      ]);

      return {
        ...member,
        stats: {
          clientsManaged,
          activeTasks,
          lastActive: recentActivity?.createdAt || member.lastLogin
        }
      };
    }));

    // Team performance metrics
    const performance = {
      totalActiveMembers: teamMembers.length,
      totalClientsManaged: teamStats.reduce((sum, m) => sum + m.stats.clientsManaged, 0),
      totalActiveTasks: teamStats.reduce((sum, m) => sum + m.stats.activeTasks, 0),
      averageClientsPerMember: teamMembers.length > 0 
        ? Math.round(teamStats.reduce((sum, m) => sum + m.stats.clientsManaged, 0) / teamMembers.length) 
        : 0
    };

    res.json({
      success: true,
      data: {
        team: teamStats,
        performance
      }
    });

  } catch (error) {
    console.error('Get team overview error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération de l\'équipe',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get team activity
// @route   GET /api/users/team/activity
// @access  Private (manager, admin)
exports.getTeamActivity = async (req, res) => {
  try {
    const { days = 7 } = req.query;

    const since = new Date();
    since.setDate(since.getDate() - parseInt(days));

    const activities = await ActivityLog.find({
      createdAt: { $gte: since }
    })
      .populate('userId', 'nom prenom email')
      .sort({ createdAt: -1 })
      .limit(100);

    // Group by user
    const byUser = activities.reduce((acc, activity) => {
      const userId = activity.userId?._id || 'system';
      if (!acc[userId]) {
        acc[userId] = {
          user: activity.userId || { nom: 'Système', prenom: '', email: 'system' },
          activities: []
        };
      }
      acc[userId].activities.push(activity);
      return acc;
    }, {});

    res.json({
      success: true,
      data: {
        total: activities.length,
        byUser: Object.values(byUser),
        recent: activities.slice(0, 20)
      }
    });

  } catch (error) {
    console.error('Get team activity error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération de l\'activité',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get team performance
// @route   GET /api/users/team/performance
// @access  Private (manager, admin)
exports.getTeamPerformance = async (req, res) => {
  try {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const performance = await User.aggregate([
      {
        $match: { isActive: true }
      },
      {
        $lookup: {
          from: 'clients',
          let: { userId: '$_id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $or: [
                    { $eq: ['$createdBy', '$$userId'] },
                    { $eq: ['$responsableInterne', '$$userId'] }
                  ]
                },
                createdAt: { $gte: thirtyDaysAgo }
              }
            },
            { $count: 'count' }
          ],
          as: 'newClients'
        }
      },
      {
        $lookup: {
          from: 'activitylogs',
          let: { userId: '$_id' },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ['$userId', '$$userId'] },
                createdAt: { $gte: thirtyDaysAgo }
              }
            },
            { $count: 'count' }
          ],
          as: 'activities'
        }
      },
      {
        $project: {
          nom: 1,
          prenom: 1,
          email: 1,
          role: 1,
          newClients: { $ifNull: [{ $arrayElemAt: ['$newClients.count', 0] }, 0] },
          activities: { $ifNull: [{ $arrayElemAt: ['$activities.count', 0] }, 0] },
          lastLogin: 1
        }
      },
      {
        $sort: { newClients: -1 }
      }
    ]);

    res.json({
      success: true,
      data: performance
    });

  } catch (error) {
    console.error('Get team performance error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des performances',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Export users to CSV
// @route   GET /api/users/export/csv
// @access  Private (admin only)
exports.exportUsers = async (req, res) => {
  try {
    const users = await User.find({})
      .select('-password -twoFactorSecret -resetPasswordToken -resetPasswordExpire')
      .lean();

    const fields = [
      'Email',
      'Nom',
      'Prénom',
      'Rôle',
      'Statut',
      'Dernière connexion',
      'Créé le',
      '2FA Activé'
    ];

    let csv = fields.join(',') + '\n';

    users.forEach(user => {
      const row = [
        `"${user.email || ''}"`,
        `"${user.nom || ''}"`,
        `"${user.prenom || ''}"`,
        `"${user.role || ''}"`,
        user.isActive ? 'Actif' : 'Inactif',
        `"${user.lastLogin ? new Date(user.lastLogin).toLocaleDateString('fr-FR') : 'Jamais'}"`,
        `"${new Date(user.createdAt).toLocaleDateString('fr-FR')}"`,
        user.twoFactorEnabled ? 'Oui' : 'Non'
      ];
      csv += row.join(',') + '\n';
    });

    await logActivity({
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'EXPORT',
      entityType: 'user',
      metadata: { format: 'csv', count: users.length },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=users.csv');
    res.send(csv);

  } catch (error) {
    console.error('Export users error:', error);
    res.status(500).json({
      message: 'Erreur lors de l\'export',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get all activity logs
// @route   GET /api/users/logs/all
// @access  Private (admin only)
exports.getAllActivityLogs = async (req, res) => {
  try {
    const { page = 1, limit = 50, userId, action, entityType } = req.query;

    const filter = {};
    if (userId) filter.userId = userId;
    if (action) filter.action = action;
    if (entityType) filter.entityType = entityType;

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    const logs = await ActivityLog.find(filter)
      .populate('userId', 'nom prenom email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    const total = await ActivityLog.countDocuments(filter);

    res.json({
      success: true,
      data: logs,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });

  } catch (error) {
    console.error('Get all activity logs error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des logs',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Get user activity logs
// @route   GET /api/users/logs/user/:userId
// @access  Private (admin only)
exports.getUserActivityLogs = async (req, res) => {
  try {
    const { userId } = req.params;
    const { page = 1, limit = 50 } = req.query;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'ID utilisateur invalide' });
    }

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    const logs = await ActivityLog.find({ userId })
      .populate('userId', 'nom prenom email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    const total = await ActivityLog.countDocuments({ userId });

    res.json({
      success: true,
      data: logs,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });

  } catch (error) {
    console.error('Get user activity logs error:', error);
    res.status(500).json({
      message: 'Erreur lors de la récupération des logs',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};